# Front: the Flow view, one fix

Round three passed in the browser: drawing, alignment, hover, themes and speed. One thing is left, in `FlowTree.tsx`.

When a change interrupts a movement, each line still runs exactly one frame behind its node (up to 22px). Both are
written together, but Chromium starts the `d` transition one frame after the `transform` one. Claude tried this in the
browser, right before `if (newlyPlaced.length) {` in the geometry effect, and the distance became 0 in every frame:

```ts
for (const animation of el.getAnimations({ subtree: true }))
  if (animation instanceof CSSTransition && animation.pending && (animation.transitionProperty === 'transform' || animation.transitionProperty === 'd'))
    animation.startTime = document.timeline.currentTime
```

Add it there, with a short comment that says why, and correct the comment above it if it no longer holds. Change nothing
else. Run `npm run typecheck`. End with one line.
