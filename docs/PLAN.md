# Plan de Hive

Electron + React + TypeScript. La v1 es solo terminal: sin chat UI.

| Build | Back (Claude) | Front (Astra) |
|---|---|---|
| 0 | Scaffold, contrato tipado, backend falso | Nada |
| 1 | Terminales en proceso aparte, proyectos, persistencia | Diseño glass, layout, sidebar, tabs, splits |
| 2 | Archivos, Git, worktrees | Explorer, editor, diffs, panel Git |
| 3 | Cuentas, usage, estado de agentes | Barra de usage, cuentas, notificaciones |
| 4 | Settings y shortcuts | Pantalla de settings, editor de shortcuts, `Ctrl+K` |
| 5 | Empaquetado y pruebas | Pulido visual |

Al cerrar cada build, Claude revisa el código del front, integra y prueba la app real.

## Decisiones

- Las cuentas usan el login de cada CLI. Hive nunca ve la contraseña.
- Los permisos de los agentes arrancan en `ask`. `full-access` es opcional, por agente.
- Los shortcuts siguen los de Orca en cada sistema y todos se pueden cambiar.
- En Linux el blur detrás de la ventana lo pone el compositor. `solid` es el respaldo.
- El paquete es de pacman. No hay AppImage: las terminales siguen vivas al cerrar la ventana, y un
  AppImage desmonta sus archivos en ese momento. Un `.deb` hay que compilarlo en un sistema más viejo,
  porque `node-pty` queda atado a la glibc de la máquina que lo compila.
- `npm run dev` guarda sus datos en `Hive Dev`, aparte de la app instalada.

## Fuera de la v1

Chat UI, bots, mobile, SSH y VMs, browser, voz, plugins, mascotas y
telemetría.

## Roadmap

Después de la 0.1.21. Cada punto es una rama y una PR.

| # | Qué | Back (Claude) | Front (Astra) |
|---|---|---|---|
| 1 | **Review**: todo lo que cambió un worktree contra su base, comentarios por línea y envío al agente | `review.*` y el diff `since` | Pestaña Review |
| 2 | **Preparar worktrees**: comando y archivos a copiar (`.env`) por proyecto al crear uno | Ajustes por proyecto y ejecución | Pantalla del proyecto |
| 3 | **Pull requests**: crear, ver checks y mergear | `pulls.*` sobre `gh` | Acciones en Review, Source Control y Flow |
| 4 | **Desde la última revisión**: ver solo lo que el agente cambió tras enviar los comentarios | Una marca al enviar | Filtro en Review |
| 5 | **Inbox**: clic derecho, *Mark as read* | Ya está (`inbox.markRead`) | Menú |
