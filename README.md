# HydroOJ IOI Resolver

HydroOJ 的 IOI / StrictIOI 封榜滚榜插件。适用于比赛结束后的投屏演示。

## 安装

将仓库放到 HydroOJ 插件目录，运行 `hydrooj addon add /绝对路径/hydro_ioi_resolver`，然后重启 HydroOJ。插件使用 HydroOJ 5.0.7 提供的计分接口和前端依赖。

## 使用

1. 登录有比赛编辑权限的账号，在已结束的 IOI / StrictIOI 比赛排行榜选择 **IOI Resolver**。
2. 屏幕先显示冻结时的成绩。前进一步定位到榜尾，再依次聚焦队伍、选题、揭晓判定。涨分后如有排名变化会播放队伍移动，并继续处理当前榜行。
3. 按 `→`、`N` 或空格前进，按 `←` 回退，按 `0` 重开。底部也可控制连播、倍速、暂停和全屏。

队名下方的题块使用灰色表示未提交，红色表示已提交但为零分，蓝色表示还有封榜提交。部分分越接近满分，绿色越深。满分显示纯绿，全场最早达到满分的队伍显示流光绿。StrictIOI 以累计子任务分数首次达到满分的提交为准。

题块分数居中。蓝色题块显示封榜前最高分，右上角 `(+n)` 表示仍有 `n` 次封榜提交待揭晓。没有有效封榜或待揭提交时显示静态榜；存在未终判提交或与 Hydro 的最终成绩不一致时，页面会显示对应原因。

## 权限配置

默认 `requireEditPerm: true`，非比赛所有者须具备 `PERM_EDIT_CONTEST`。将该项设为 `false` 后改为检查 `PERM_VIEW_CONTEST_HIDDEN_SCOREBOARD`。Hydro 的原排行榜访问权限仍适用。

## 测试

使用 Node.js 24 运行 `npm test`，覆盖揭榜顺序、倒放、StrictIOI 子任务累计、小数权重、并列、打星和 IOI 罚时移动。
