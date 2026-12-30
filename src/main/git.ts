import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

export async function git(directory: string, ...args: string[]) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } as NodeJS.ProcessEnv
  // A parent process may itself have been started from a Git hook.
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX',
    'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_GLOB_PATHSPECS', 'GIT_ICASE_PATHSPECS'])
    delete env[key]
  try {
    const { stdout } = await run('git', ['--literal-pathspecs', ...args], {
      cwd: directory, env, windowsHide: true, timeout: 60000,
    })
    return stdout
  } catch (err) {
    const error = err as NodeJS.ErrnoException & { stderr?: string }
    if (error.code === 'ENOENT') throw Error('未找到 Git，请检查 Git 安装和项目目录。')
    if (error.stderr?.includes('not a git repository')) throw Error('当前游戏项目不在 Git 仓库中。')
    throw Error(error.stderr?.trim().slice(0, 500) || 'Git 操作失败，请检查仓库状态。')
  }
}

export async function modifiedTables(directory: string, paths: string[]) {
  const prefix = (await git(directory, 'rev-parse', '--show-prefix')).replace(/\r?\n$/, '')
  const allowed = new Map(paths.map(path => [prefix + path, path]))
  const status = await git(directory, 'status', '--porcelain=v2', '--branch', '-z',
    '--no-renames', '--untracked-files=no', '--', 'data')
  let branch = ''
  let head = ''
  const files: string[] = []
  for (const line of status.split('\0')) {
    if (line.startsWith('# branch.head ')) branch = line.slice('# branch.head '.length)
    if (line.startsWith('# branch.oid ')) head = line.slice('# branch.oid '.length)
    // Ordinary porcelain v2 records have eight space-delimited fields before the literal path.
    if (!line.startsWith('1 ')) continue
    const path = allowed.get(line.split(' ').slice(8).join(' '))
    if (!path) continue
    const state = line.slice(2, 4)
    if (state === 'MM' || state === 'AM') throw Error(`${path} 含有部分暂存的修改，请先在 Git 中核对。`)
    if (['.M', 'M.', 'A.'].includes(state)) files.push(path)
  }
  if (!files.length) throw Error('没有可提交的数值文件修改，请先导出并确保文件已由 Git 跟踪。')
  return { branch, head, files }
}
