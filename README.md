# XACC工具

XACC 工具的网页版。规则与算法移植自 [SleepingCui/tuftools](https://github.com/SleepingCui/tuftools) 的 `xacc` 工具（参考上游提交 `f32c84a1ceadc0fb8245f403eae7a34cca0cb822`）。

## 功能

- **正算**：输入各判定的次数，按固定权重计算 XACC 准确度与判定构成。
- **反推**：给定总物量、目标 XACC 与可选的固定次数，搜索最优判定分布。可选「自动选择」「精确 DP」「分支定界」「旧版 map DP」；旧版 map DP 不保证全局最优。
- **等效组合**：用精确 DP 列出与目标中心距离相同的组合；先最小化目标误差，再最小化难度系数。固定次数在这里是下限，不是锁定值。
- **模型设置**：普通（7 种判定）与 XPerfect（9 种判定）两套判定表；可调整难度系数、系数精度和求解预算。设置保存在当前浏览器的 `localStorage`。
- **语言**：支持简体中文、English、한국어，会自动采用浏览器语言，也可在页面顶部随时切换；选择会保存在本机。
- **外观**：默认跟随系统，可在页面顶部切换浅色或深色模式；选择同样保存在本机。

## 运行和构建

已在 Node.js 24 / npm 11 下验证。

```powershell
npm install
npm run dev       # 本地开发
npm test          # 90 个回归测试
npm run build     # 类型检查并生成 dist/
npm run preview   # 预览构建结果
```

## 这是一个纯静态页面

构建后的 `dist/` 只有以下文件，没有服务端代码、数据库或 API：

```text
dist/index.html
dist/assets/index-*.js            # 页面逻辑
dist/assets/index-*.css
dist/assets/solver.worker-*.js    # Web Worker 求解线程
```

- `vite.config.ts` 中 `base: './'`，资源使用相对路径；已通过纯静态文件服务器在 `/xacctools/` 子路径下验证，可部署到 GitHub Pages 等静态托管。
- 正算、反推、等效组合与模型校验都在浏览器内完成。Web Worker 也是由浏览器下载并执行的普通静态 JS，不是后端计算服务。
- 页面运行时不请求第三方字体、CDN 或外部接口，样式只使用系统字体。唯一的 GitHub 链接需要用户主动点击才会打开。
- 因为没有后端，不能通过 `file://` 双击 `index.html` 运行：浏览器会限制 ES 模块和 Worker。把 `dist/` 放到任意静态 Web 服务器（或 `npm run preview`）即可。

## 目录

```text
src/lib/xacc.ts          判定表、权重、精度、模型归一化与格式化
src/lib/solver.ts        正算、反推、等效组合、旧版 map DP
src/lib/solver.worker.ts 在独立线程执行求解
src/lib/workerClient.ts  主线程与 Worker 的请求、取消、超时
src/lib/forms.ts         表单解析与校验
src/lib/workspace.ts     界面状态与本地持久化
src/lib/i18n.ts          简体中文 / English / 한국어 文案与插值
src/lib/theme.ts         主题偏好与本地持久化
src/views/               正算、反推、等效组合、模型设置页面
src/styles.css           简洁表单样式与深色模式配色
```

## 验证记录

- `npm test`：90/90 通过（81 个算法测试、7 个多语言测试、2 个主题测试）。
- `npm run typecheck`、`npm run build`：通过。
- 上一轮界面验证已在桌面 1440×1000 与移动端 390×844 下跑通四个页面：正算改数、错误输入提示、反推、反向修改后旧结果的失效提示、等效组合分页、模型设置与刷新后保留设置均通过。
- 静态验证中，浏览器只发出文档、JS、CSS 与 `solver.worker-*.js` 的 `GET` 请求，没有 `POST`、外部资源或接口调用。
- 深色模式与三语言界面的最新一轮自动浏览器回归尚未完成；当前已通过类型检查、生产构建和全部单元测试。

## 许可

上游 `tuftools` 采用 MIT License；原始许可文本见 [LICENSE](LICENSE)。
