const { rmSync } = require('node:fs')
const { join } = require('node:path')

/** Electron's own files cannot be left out with `files`, so this takes them out once they are in place. */
exports.default = ({ electronPlatformName, appOutDir }) => {
  // 25 MB that compile WebGPU shaders. Hive draws with WebGL, which uses d3dcompiler_47.dll.
  if (electronPlatformName === 'win32') rmSync(join(appOutDir, 'dxcompiler.dll'))
}
