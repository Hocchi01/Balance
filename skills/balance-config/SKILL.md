---
name: balance-config
description: 在 Godot 游戏项目中接入、修改或检查 Balance v1 怪物数值表。涉及 data/monsters.json、monsters.schema.json、怪物基础值、x-game-key 映射或 x-icon 头像时使用。
metadata:
  version: "1.0.0"
---

# Balance 游戏配置

以含 `project.godot` 的游戏目录为根。先读项目中的目标配置，按本技能和随附模板核对。模板路径相对于本文件，游戏路径相对于项目根。无需访问 Balance 仓库。

| 游戏路径 | 用途 | 随附模板 |
| --- | --- | --- |
| `project.godot` | 标记项目根，保留原文件 | 无 |
| `data/monsters.json` | 游戏加载的基础数值，Balance 导出只替换此文件 | [完整数据样例](assets/monsters.json) |
| `tools/tables/schemas/monsters.schema.json` | 固定结构、显示信息、数值约束和游戏键映射 | [标准 Schema](assets/monsters.schema.json) |

三个文件均用 UTF-8，每个至多 1 MiB，使用真实目录和普通单链接文件。JSON 不带 BOM、注释、重复键或尾逗号。

## 按任务选择改动

- **首次接入**。只创建缺失的目录和文件。复制标准 Schema，按数据样例组织已确认的游戏基础值。样例数值仅供示范，已有表不要整份覆盖。核对游戏加载器实际读取 `res://data/monsters.json` 并按映射使用数值。
- **调整数值**。按怪物 ID 和字段定位，只改数据中的目标数字，保留其余数值、键顺序和头像。不要把本机草稿、F3 调试覆盖或滑条范围写进基础值。例如将遗迹石像鬼移速调为 95，改 `monsters.warden.speed` 为 `95`，游戏键是 `warden_speed`。
- **调整头像**。只改下面指定位置的 `x-icon`。
- **新增表、怪物或字段**。Balance v1 仅识别这张固定表。先说明所需的编辑器结构、导出和游戏加载器变更，不能只扩展项目 JSON 就当作已兼容。升级技能不改变数据版本。

## 数据和字段

顶层只含数字 `schema_version: 1` 和对象 `monsters`。后者按稳定 ID 索引，共 5 行、33 个必填数值。每行只写下表列出的字段，不补空值。新表按样例顺序、两空格缩进、文件末尾换行。

| ID | 字段 |
| --- | --- |
| `slime` 史莱姆 | health, damage, cooldown, hop_interval, hop_distance, hop_charge, hop_air, hop_height |
| `warden` 遗迹石像鬼 | health, damage, cooldown, speed, walk_rate |
| `crab` 宝箱寄居蟹 | health, damage, cooldown, speed, walk_rate |
| `mushroom` 蘑菇怪 | health, damage, cooldown, range, hold, speed, hop_interval, hop_distance, hop_charge, hop_air, hop_height |
| `slime_king` 史莱姆国王 | health, damage, range, radius |

字段定义位于 `properties.monsters.properties.<id>.properties.<字段>`。用 `title`、`x-group`、`x-unit` 确认含义和单位，用 `x-game-key` 查游戏键，别拼接前缀或把游戏键直接写作数据字段。史莱姆的跳跃键是 `hop_*`，国王用 `king_*`。蘑菇怪的 `speed` 表示子弹速度，国王的 `range` 表示单跳距离。

逐项检查，普通 JSON Schema 校验器可能跳过自定义规则。

1. 所有值是有限 JSON 数字，避免字符串、指数写法和转换为 JavaScript Number 再写回时会丢失有效数字的值。
2. `type: integer`、`multipleOf: 1` 仅用于史莱姆和蘑菇怪的 `hop_distance`、`hop_height`。其余为 `number`、`multipleOf: 0.01`，最多两位小数，包括国王的 `range`。
3. `x-sign: nonnegative` 允许 0，适用于全部 `damage`、石像鬼和寄居蟹的 `speed`、两处 `hop_height` 和蘑菇怪的 `hold`。其余 `positive` 必须大于 0。
4. 蘑菇怪必须满足 `hold <= range`。例如吐弹距离 250 时，停步距离 250 合法，251 非法。若要求的修改会违反约束，说明冲突，不擅自联动调整其他值。

## Schema 和头像

去掉各行可选的 `x-icon` 后，解析结果须与标准 Schema 一致，包括标题、单位、分组和 `required` 数组顺序。不能通过改 Schema 放宽限制。Balance 也识别完整的旧版固定上下限结构，仍按现行符号和精度规则校验。遇到旧版时保留原结构，按随附标准核对数值，不混用两版规则。

在 `properties.monsters.properties.<id>` 内与 `title` 同级放置以下成员，路径与裁剪范围换成项目实际资源。

```json
{
  "x-icon": {
    "source": "res://assets/sprites/enemies/rift_warden.png",
    "region": [0, 0, 32, 32]
  }
}
```

使用项目内的 PNG 普通文件，路径用正斜杠，禁止链接和上级目录。文件至多 1 MiB，单边至多 8192 像素，总像素至多 4194304。`region` 为源图像素整数 [左, 上, 宽, 高]，起点非负，宽高为正且不得越界，省略时取整图。加载失败会回退到内置图标。

## 修改后核对

重新解析两份 JSON，核对键集合、字段规则、关联约束与实际差异。涉及游戏读取时运行项目已有校验，确认基础值生效，关闭调试覆盖后可恢复基础值。若 Balance 已打开，提醒先保留未导出的编辑再重新载入，外部改动会阻止旧会话导出。报告改动字段、前后值及实际验证范围。
