---
name: balance-config
description: 在 Godot 游戏项目中创建、修改或审查 Balance 配置表。涉及 data 目录下的表数据、tools/tables/schemas 下的 JSON Schema、字段约束、显示信息、游戏键映射或表结构迁移时使用。
metadata:
  version: "1.2.0"
---

# Balance 配置表

从包含 `project.godot` 的游戏根目录开始。按表名定位数据和 Schema，再查游戏中加载该表的代码与测试。所有规则都可从本技能和当前游戏项目获取。

## 一张表对应一对文件

| 相对路径 | 职责 |
| --- | --- |
| `data/<table>.json` | 游戏读取的基础数据。存放表结构版本、稳定的行 ID 和实际字段值。 |
| `tools/tables/schemas/<table>.schema.json` | 描述同名表的结构、字段类型、必填项、约束、显示信息和游戏键映射。 |

`<table>` 代表同一个表标识。先按文件名配对，核对 Schema 顶层 `properties` 和加载器使用的集合键。项目中有多张表时，按读取路径和映射确定目标，不凭相同的字段名批量修改。某张表的行、字段、单位、默认值和校验规则只适用于该表。

使用 UTF-8 无 BOM 的标准 JSON，避免重复键、注释和尾逗号。使用项目内真实目录和普通文件，遵守客户端的单文件大小限制（当前为 1 MiB）。

## 组织数据和 Schema

新建按 ID 索引的数值表时，可按以下结构组织。尖括号表示待替换的标识，版本和数值仅为示意。已有表遵循该表约定。

```json
{
  "schema_version": 1,
  "<table>": {
    "<row_id>": {
      "<field>": 1
    }
  }
}
```

- `schema_version` 标识该表的数据格式。在 Schema 的 `properties.schema_version.const` 和游戏加载器中保持一致。普通调值和 Skill 更新不改变它。
- 使用稳定的行 ID 和字段键，显示名称放在 Schema 的 `title`。不要把本机草稿、调试覆盖值和编辑器显示信息写入基础数据。
- 按 JSON Schema Draft-07 描述对象层次。根、集合和行分别声明 `type`、`properties`、`required` 和额外键策略。固定结构用 `additionalProperties: false` 拒绝未声明键。每层的 `required` 只列该层必填的键。
- 对逐行声明的表，数据路径 `<table>.<row_id>.<field>` 对应 Schema 路径 `properties.<table>.properties.<row_id>.properties.<field>`。按目标行读取定义，同名字段在不同行可能有不同含义。

下面是与上面数据配套的最小 Schema。替换占位符时同步修改 `properties` 和 `required`，并按实际需要补充约束与映射。

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "additionalProperties": false,
  "required": ["schema_version", "<table>"],
  "properties": {
    "schema_version": { "const": 1 },
    "<table>": {
      "type": "object",
      "additionalProperties": false,
      "required": ["<row_id>"],
      "properties": {
        "<row_id>": {
          "type": "object",
          "additionalProperties": false,
          "required": ["<field>"],
          "properties": {
            "<field>": { "type": "number" }
          }
        }
      }
    }
  }
}
```

## 读懂字段定义

| Schema 属性 | 修改时如何使用 |
| --- | --- |
| `type`、`multipleOf` | 按声明写入正确的 JSON 类型。数值须有限且能无损读写。`integer` 要求整数，`multipleOf` 指定步长，例如 0.05 要求是 0.05 的整数倍。 |
| `minimum`、`maximum` 等 | 按该表生效的约束检查边界，注意是否包含端点。不要用调试滑条范围推断数据范围。 |
| `x-sign` | 声明为 `positive` 时必须大于 0，`nonnegative` 时允许 0。未声明时按该表其他规则判断。 |
| `title`、`x-group`、`x-unit` | 核对显示名、编辑分组和计量单位，先换算到目标单位再写入。 |
| `x-game-key` | 显式映射到游戏端使用的键。多行可以使用相同的游戏键，定位修改时须同时核对表名、行 ID 和字段键。 |
| `x-less-or-equal` | 填写同一行中的另一个数据字段键，要求当前值小于等于该字段。仅在两列同时存在且业务需要时声明。 |
| `x-icon` | 对支持行图标的表，放在行定义中，与 `title` 同级。`source` 指向项目内的 `res://` PNG，可选 `region` 为源图像素整数 [左, 上, 宽, 高]，裁剪范围必须在图内。 |

扩展属性按表选用。通用 JSON Schema 校验器可能忽略 `x-*`，跨字段关系、跨表引用和旧版兼容行为还要核对游戏加载器、项目校验脚本及测试。

## 按改动范围执行

1. **只调值**。确认表、行 ID、字段、单位和允许范围，只改目标数据。保留未涉及的键、顺序和格式。如果目标值与关联约束冲突，指出冲突字段和可行范围，避免擅自放宽 Schema 或改动其他值。
2. **改显示信息**。只调整该表允许自定义的 Schema 属性。部分客户端会严格比对内置结构，标题、分组及数组顺序也可能影响兼容性。
3. **新建表或调整结构**。同时核对数据、Schema、加载器、默认值、引用和测试。改名或删除前查找旧键的消费者。需要变更格式版本时给出旧数据迁移方式。新表按上述路径配对，缺失的定义以已确认的业务需求为依据，避免复制其他表的业务规则。
4. **验证**。重新解析两份 JSON，按目标 Schema 校验数据，再运行项目已有的业务校验和加载测试。检查实际差异，确认游戏读到预期值且没有回退到默认值。报告涉及的表、字段路径、前后值和未验证项。

## 让 Balance 识别新表

支持多表的客户端在打开项目和重新载入时扫描 `tools/tables/schemas/` 的直接子文件，按同名的 `data/<table>.json` 配对。文件名、顶层集合键和 Schema 的集合键须一致，`schema_version` 须与 `const` 的整数值相同。至少提供一个有数值的字段。

使用上面的固定对象结构和 `number` 或 `integer` 字段。按行显式列出属性，不使用数组、动态键、外部引用或组合 Schema。可选字段未出现在数据中时不会生成可编辑值。表名优先取集合的 `title`，其次取根标题和文件标识。未分组的字段归入「基础属性」。

外部改动前先保留未导出的编辑，再重新载入。检查左侧表目录中的表名、行数和分组。异常项可点击查看原因。草稿按项目和表隔离，确认导出只替换当前数据文件。未实际验证时单独说明。
