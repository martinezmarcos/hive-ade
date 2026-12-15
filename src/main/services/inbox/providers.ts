import { execFile } from 'node:child_process'
import { HiveError, type InboxCredentials, type InboxDetail, type InboxItem, type InboxProvider } from '@shared/contract'
import type { Env } from '../shell-env'
import { which } from '../agents'
import { adfToText, basic, htmlToText, json, siteOf, textToAdf, time, type Fetch, type Json } from './http'

/** What is stored, sealed. */
export type Secret = { site: string; email: string; token: string }
export type Found = Omit<InboxItem, 'unread' | 'provider' | 'id'>
/** `ref` is what the provider needs to find the item again. */
export type Entry = { item: Found; ref: Json }
export type Tools = { fetch: Fetch; env: Promise<Env> }

/** Endpoints and queries follow MonoCode's inbox (MIT, see NOTICE). */
export type Provider = {
  name: string
  /** Checks the input and says who it belongs to. */
  connect(tools: Tools, input: InboxCredentials): Promise<{ secret: Secret; account: string; site: string | null }>
  list(tools: Tools, secret: Secret): Promise<Entry[]>
  detail(tools: Tools, secret: Secret, ref: Json): Promise<InboxDetail>
  comment(tools: Tools, secret: Secret, ref: Json, text: string): Promise<void>
}

const LIMIT = 50
const tokenOf = (input: InboxCredentials) => {
  const token = input.token?.trim().replace(/^Bearer\s+/i, '')
  if (!token || /\s/.test(token)) throw new HiveError('invalid', 'Paste the token.')
  return token
}
/** Oldest first, as a conversation reads. */
const thread = (body: string, comments: InboxDetail['comments'], moreComments: boolean): InboxDetail => ({
  body: body.trim(), moreComments, comments: comments.filter((c) => c.body.trim()).sort((a, b) => a.createdAt - b.createdAt)
})

// GitHub, through the CLI the user already signed in with.

async function gh({ env: shell }: Tools, args: string[], body?: unknown): Promise<any> {
  const env = await shell
  const file = await which('gh', env['PATH'] ?? '')
  if (!file) throw new HiveError('not-installed', 'Install the GitHub CLI (gh) and run "gh auth login".')
  return new Promise((resolve, reject) => {
    const child = execFile(
      file, ['api', ...args, ...(body === undefined ? [] : ['--input', '-'])],
      { env: { ...env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' }, timeout: 30_000, maxBuffer: 20_000_000 },
      (error, stdout, stderr) => {
        if (error) {
          return reject(
            /auth login|HTTP 401/.test(stderr)
              ? new HiveError('signed-out', 'The GitHub CLI is signed out. Run "gh auth login".')
              : new HiveError('network', stderr.trim().split('\n').at(-1)?.slice(0, 200) || 'GitHub did not answer.')
          )
        }
        try {
          resolve(JSON.parse(stdout))
        } catch {
          reject(new HiveError('network', 'GitHub sent an answer Hive could not read.'))
        }
      }
    )
    child.stdin?.on('error', () => {})
    child.stdin?.end(body === undefined ? undefined : JSON.stringify(body))
  })
}
const github: Provider = {
  name: 'GitHub',
  connect: async (tools) => {
    const user = await gh(tools, ['user'])
    return { secret: { site: '', email: '', token: '' }, account: String(user.login), site: null }
  },
  list: async (tools) => {
    const find = async (query: string, reason: InboxItem['reason']) =>
      ((await gh(tools, ['-X', 'GET', 'search/issues', '-f', `q=is:open archived:false ${query}`, '-f', 'sort=updated', '-f', `per_page=${LIMIT}`])).items as Json[])
        .map((row): Entry => {
          const place = String(row['repository_url']).split('/').slice(-2).join('/')
          return {
            ref: { place, number: row['number'] },
            item: {
              kind: row['pull_request'] ? 'pull' : 'issue', key: `#${row['number']}`, title: row['title'], url: row['html_url'],
              state: 'Open', place, author: row['user']?.login ?? null, labels: (row['labels'] ?? []).map((l: Json) => l['name']),
              draft: !!row['draft'], reason, updatedAt: time(row['updated_at'])
            }
          }
        })
    // Each search counts against a limit of 30 a minute.
    return [
      ...(await find('is:pr review-requested:@me', 'review')),
      ...(await find('assignee:@me', 'assigned')),
      ...(await find('is:pr author:@me', 'author'))
    ]
  },
  detail: async (tools, _secret, { place, number }) => {
    const path = `repos/${place}/issues/${number}`
    const [item, comments] = await Promise.all([gh(tools, [path]), gh(tools, [`${path}/comments?per_page=100`])])
    return thread(
      item.body ?? '',
      (comments as Json[]).map((c) => ({ id: String(c['id']), author: c['user']?.login ?? '', body: c['body'] ?? '', createdAt: time(c['created_at']) })),
      item.comments > comments.length
    )
  },
  comment: async (tools, _secret, { place, number }, body) => void (await gh(tools, ['-X', 'POST', `repos/${place}/issues/${number}/comments`], { body }))
}

// Linear

const linearCall = async ({ fetch }: Tools, token: string, query: string, variables: Json = {}): Promise<any> => {
  const answer = await json(fetch, 'Linear', 'https://api.linear.app/graphql', { method: 'POST', headers: { Authorization: token }, body: { query, variables } })
  if (!answer.data) throw new HiveError('network', String(answer.errors?.[0]?.message ?? 'Linear sent an empty answer.').slice(0, 200))
  return answer.data
}
const linear: Provider = {
  name: 'Linear',
  connect: async (tools, input) => {
    const token = tokenOf(input)
    const { viewer, organization } = await linearCall(tools, token, 'query { viewer { displayName name } organization { name } }')
    return { secret: { site: '', email: '', token }, account: viewer.displayName || viewer.name, site: organization?.name ?? null }
  },
  list: async (tools, { token }) => {
    const { issues } = await linearCall(
      tools, token,
      `query Inbox($first: Int!, $filter: IssueFilter) {
        issues(first: $first, filter: $filter, orderBy: updatedAt) {
          nodes { id identifier title url updatedAt state { name } team { name } project { name } labels { nodes { name } } creator { displayName } }
        }
      }`,
      { first: LIMIT, filter: { assignee: { isMe: { eq: true } }, state: { type: { nin: ['completed', 'canceled'] } } } }
    )
    return (issues.nodes as Json[]).map((row) => ({
      ref: { id: row['id'] },
      item: {
        kind: 'issue', key: row['identifier'], title: row['title'], url: row['url'], state: row['state']?.name ?? '',
        place: row['project']?.name ?? row['team']?.name ?? '', author: row['creator']?.displayName ?? null,
        labels: (row['labels']?.nodes ?? []).map((l: Json) => l['name']), draft: false, reason: 'assigned', updatedAt: time(row['updatedAt'])
      }
    }))
  },
  detail: async (tools, { token }, { id }) => {
    const { issue } = await linearCall(
      tools, token,
      `query Issue($id: String!) { issue(id: $id) { description comments(first: 100) {
        pageInfo { hasNextPage } nodes { id body createdAt user { displayName } } } } }`,
      { id }
    )
    return thread(
      issue.description ?? '',
      (issue.comments.nodes as Json[]).map((c) => ({ id: c['id'], author: c['user']?.displayName ?? '', body: c['body'], createdAt: time(c['createdAt']) })),
      issue.comments.pageInfo.hasNextPage
    )
  },
  comment: async (tools, { token }, { id }, body) => {
    const { commentCreate } = await linearCall(tools, token, 'mutation Comment($input: CommentCreateInput!) { commentCreate(input: $input) { success } }', { input: { issueId: id, body } })
    if (!commentCreate.success) throw new HiveError('network', 'Linear did not accept the comment.')
  }
}

// Jira Cloud

const jiraCall = ({ fetch }: Tools, { site, email, token }: Secret, path: string, body?: unknown) =>
  json(fetch, 'Jira', `${site}/rest/api/3${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: basic(email, token) }, body })
const jira: Provider = {
  name: 'Jira',
  connect: async (tools, input) => {
    const name = input.site?.trim() ?? ''
    const email = input.email?.trim() ?? ''
    if (!email.includes('@')) throw new HiveError('invalid', 'Enter the email of your Atlassian account.')
    const secret = { site: siteOf(/^[\w-]+$/.test(name) ? `${name}.atlassian.net` : name, 'Jira site'), email, token: tokenOf(input) }
    const me = await jiraCall(tools, secret, '/myself')
    return { secret, account: me.displayName ?? email, site: new URL(secret.site).host }
  },
  list: async (tools, secret) => {
    const { issues } = await jiraCall(tools, secret, '/search/jql', {
      jql: 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC', maxResults: LIMIT,
      fields: ['summary', 'status', 'project', 'labels', 'updated', 'reporter']
    })
    return (issues as Json[]).map(({ key, fields }) => ({
      ref: { key },
      item: {
        kind: 'issue', key, title: fields.summary, url: `${secret.site}/browse/${key}`, state: fields.status?.name ?? '',
        place: fields.project?.name ?? '', author: fields.reporter?.displayName ?? null, labels: fields.labels ?? [], draft: false,
        reason: 'assigned', updatedAt: time(fields.updated)
      }
    }))
  },
  detail: async (tools, secret, { key }) => {
    const path = `/issue/${encodeURIComponent(key)}`
    const [issue, page] = await Promise.all([
      jiraCall(tools, secret, `${path}?fields=description`), jiraCall(tools, secret, `${path}/comment?maxResults=${LIMIT}&orderBy=-created`)
    ])
    return thread(
      adfToText(issue.fields.description),
      (page.comments as Json[]).map((c) => ({ id: c['id'], author: c['author']?.displayName ?? '', body: adfToText(c['body']), createdAt: time(c['created']) })),
      page.total > page.comments.length
    )
  },
  comment: async (tools, secret, { key }, text) => void (await jiraCall(tools, secret, `/issue/${encodeURIComponent(key)}/comment`, { body: textToAdf(text) }))
}

// GitLab

const gitlabCall = ({ fetch }: Tools, { site, token }: Secret, path: string, body?: unknown) =>
  json(fetch, 'GitLab', `${site}/api/v4${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'PRIVATE-TOKEN': token }, body })
const gitlabPath = ({ project, kind, number }: Json) => `/projects/${project}/${kind === 'pull' ? 'merge_requests' : 'issues'}/${number}`
const gitlab: Provider = {
  name: 'GitLab',
  connect: async (tools, input) => {
    const secret = { site: siteOf(input.site?.trim() || 'gitlab.com', 'GitLab', true), email: '', token: tokenOf(input) }
    const me = await gitlabCall(tools, secret, '/user')
    return { secret: { ...secret, email: String(me.username) }, account: me.username, site: new URL(secret.site).host }
  },
  list: async (tools, secret) => {
    const find = async (path: string, kind: InboxItem['kind'], reason: InboxItem['reason']) =>
      ((await gitlabCall(tools, secret, `/${path}&state=opened&order_by=updated_at&per_page=${LIMIT}`)) as Json[]).map((row): Entry => ({
        ref: { project: row['project_id'], kind, number: row['iid'] },
        item: {
          kind, key: `${kind === 'pull' ? '!' : '#'}${row['iid']}`, title: row['title'], url: row['web_url'], state: 'Open',
          place: String(row['references']?.full ?? '').replace(/[#!]\d+$/, ''), author: row['author']?.username ?? null, labels: row['labels'] ?? [],
          draft: !!row['draft'], reason, updatedAt: time(row['updated_at'])
        }
      }))
    return (
      await Promise.all([
        find(`merge_requests?scope=all&reviewer_username=${encodeURIComponent(secret.email)}`, 'pull', 'review'),
        find('merge_requests?scope=assigned_to_me', 'pull', 'assigned'),
        find('issues?scope=assigned_to_me', 'issue', 'assigned')
      ])
    ).flat()
  },
  detail: async (tools, secret, ref) => {
    const path = gitlabPath(ref)
    const [item, notes] = await Promise.all([
      gitlabCall(tools, secret, path), gitlabCall(tools, secret, `${path}/notes?order_by=created_at&sort=desc&per_page=100`)
    ])
    return thread(
      item.description ?? '',
      (notes as Json[]).filter((n) => !n['system']).map((n) => ({ id: String(n['id']), author: n['author']?.username ?? '', body: n['body'], createdAt: time(n['created_at']) })),
      notes.length === 100
    )
  },
  comment: async (tools, secret, ref, body) => void (await gitlabCall(tools, secret, `${gitlabPath(ref)}/notes`, { body }))
}

// Azure DevOps

const azureCall = ({ fetch }: Tools, { site, token }: Secret, path: string, body?: unknown) =>
  json(fetch, 'Azure DevOps', `${site}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: basic('', token) }, body })
const seg = encodeURIComponent
const azureThreads = ({ project, repo, number }: Json) => `/${seg(project)}/_apis/git/repositories/${seg(repo)}/pullrequests/${number}/threads?api-version=7.1`
const azureComments = ({ project, number }: Json) => `/${seg(project)}/_apis/wit/workItems/${number}/comments?api-version=7.1-preview.4`
const azure: Provider = {
  name: 'Azure DevOps',
  connect: async (tools, input) => {
    const name = input.site?.trim() ?? ''
    const full = siteOf(/^[\w-]+$/.test(name) ? `dev.azure.com/${name}` : name, 'Azure DevOps organization', true)
    // People paste the address of a project. The organization is its first part.
    const url = new URL(full)
    const organization = url.pathname.split('/')[1]
    if (url.host === 'dev.azure.com' && !organization) throw new HiveError('invalid', 'Add your organization, as in dev.azure.com/name.')
    const site = url.host === 'dev.azure.com' ? `${url.origin}/${organization}` : url.host.endsWith('.visualstudio.com') ? url.origin : full
    const secret = { site, email: '', token: tokenOf(input) }
    const { authenticatedUser: user } = await azureCall(tools, secret, '/_apis/connectionData?api-version=7.1-preview.1')
    if (!user?.id) throw new HiveError('signed-out', 'Azure DevOps did not accept the token.')
    return { secret: { ...secret, email: user.id }, account: user.providerDisplayName ?? 'Connected', site: site.replace('https://', '') }
  },
  list: async (tools, secret) => {
    const pulls = async (): Promise<Entry[]> =>
      ((await azureCall(tools, secret, `/_apis/git/pullrequests?searchCriteria.status=active&searchCriteria.reviewerId=${seg(secret.email)}&$top=${LIMIT}&api-version=7.1`)).value as Json[]).map((row) => {
        const project = row['repository'].project.name, repo = row['repository'].name, number = row['pullRequestId']
        return {
          ref: { pull: true, project, repo, number, body: row['description'] ?? '' },
          item: {
            kind: 'pull', key: `!${number}`, title: row['title'], url: `${secret.site}/${seg(project)}/_git/${seg(repo)}/pullrequest/${number}`, state: 'Active',
            place: `${project}/${repo}`, author: row['createdBy']?.displayName ?? null, labels: (row['labels'] ?? []).map((l: Json) => l['name']),
            draft: !!row['isDraft'], reason: 'review', updatedAt: time(row['creationDate'])
          }
        }
      })
    const items = async (): Promise<Entry[]> => {
      const { workItems } = await azureCall(tools, secret, `/_apis/wit/wiql?$top=${LIMIT}&api-version=7.1`, {
        query: "SELECT [System.Id] FROM WorkItems WHERE [System.AssignedTo] = @me AND [System.State] NOT IN ('Closed', 'Done', 'Removed', 'Resolved') ORDER BY [System.ChangedDate] DESC"
      })
      if (!workItems?.length) return []
      const names = ['Title', 'State', 'ChangedDate', 'CreatedBy', 'Tags', 'TeamProject'].map((f) => `System.${f}`).join(',')
      const { value } = await azureCall(tools, secret, `/_apis/wit/workitems?ids=${workItems.map((w: Json) => w['id']).join(',')}&fields=${names}&api-version=7.1`)
      return (value as Json[]).map(({ id, fields }) => {
        const project = fields['System.TeamProject']
        return {
          ref: { project, number: id },
          item: {
            kind: 'issue', key: `#${id}`, title: fields['System.Title'], url: `${secret.site}/${seg(project)}/_workitems/edit/${id}`, state: fields['System.State'],
            place: project, author: fields['System.CreatedBy']?.displayName ?? null,
            labels: String(fields['System.Tags'] ?? '').split(';').map((t) => t.trim()).filter(Boolean),
            draft: false, reason: 'assigned', updatedAt: time(fields['System.ChangedDate'])
          }
        }
      })
    }
    return (await Promise.all([pulls(), items()])).flat()
  },
  detail: async (tools, secret, ref) => {
    if (ref['pull']) {
      const { value } = await azureCall(tools, secret, azureThreads(ref))
      const comments = (value as Json[]).flatMap((t) => (t['comments'] ?? []) as Json[]).filter((c) => c['commentType'] !== 'system' && !c['isDeleted'])
      return thread(ref['body'], comments.map((c, i) => ({ id: `${c['id']}-${i}`, author: c['author']?.displayName ?? '', body: c['content'] ?? '', createdAt: time(c['publishedDate']) })), false)
    }
    const [item, page] = await Promise.all([
      azureCall(tools, secret, `/_apis/wit/workitems/${ref['number']}?api-version=7.1`), azureCall(tools, secret, azureComments(ref))
    ])
    return thread(
      htmlToText(item.fields['System.Description'] ?? item.fields['Microsoft.VSTS.TCM.ReproSteps'] ?? ''),
      ((page.comments ?? []) as Json[]).map((c) => ({ id: String(c['id']), author: c['createdBy']?.displayName ?? '', body: htmlToText(c['text'] ?? ''), createdAt: time(c['createdDate']) })),
      (page.totalCount ?? 0) > (page.comments?.length ?? 0)
    )
  },
  comment: async (tools, secret, ref, text) =>
    void (ref['pull']
      ? await azureCall(tools, secret, azureThreads(ref), { comments: [{ parentCommentId: 0, content: text, commentType: 1 }], status: 1 })
      : // The service reads this as HTML.
        await azureCall(tools, secret, azureComments(ref), { text: text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>') }))
}

export const PROVIDERS: Record<InboxProvider, Provider> = { github, linear, jira, gitlab, azure }
