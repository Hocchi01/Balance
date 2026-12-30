import { resolve } from 'node:path'
import { manageSkill } from './skill.mjs'

const usage = '用法：node scripts/install-skill.mjs [--check] <Godot 项目根目录>'

function main(args) {
  if (args.length === 1 && args[0] === '--help') return console.log(usage)
  const check = args.includes('--check')
  const [path] = args.filter(arg => arg !== '--check')
  if (!path || path.startsWith('-') || args.length !== (check ? 2 : 1)) throw Error(usage)
  const result = manageSkill(resolve(path), resolve(import.meta.dirname, '..'), !check)
  const { installed, version, dir, state } = result
  if (state === 'blocked') throw Error(result.message)
  if (state === 'newer') throw Error(`已安装 ${installed}，拒绝降级到 ${version}`)
  if (state === 'current' && !('previous' in result))
    return console.log(`balance-config ${version} 已是当前版本，未改动 ${dir}`)
  const before = check ? installed : result.previous
  const change = `${before ?? '未安装'} → ${version}`
  console.log(`${check ? '可' : '已'}${before ? '更新' : '安装'} balance-config ${change} 到 ${dir}`)
  if (check) process.exitCode = 1
}

try {
  main(process.argv.slice(2))
} catch (err) {
  console.error(err.message)
  process.exitCode = 2
}
