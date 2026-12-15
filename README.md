# filekit · Universal File Toolkit

**简体中文** · [English](./README.en.md)　|　[本地运行](#run-locally) · [扫描件转 Word](#scans-to-word) · [更多示例](#more-examples) · [测试与部署](#testing-and-deployment)

filekit 把 30 个文件工具放在浏览器里。你可以把扫描报告转成可编辑的 Word 表格、给指定 PDF 页面加水印、压缩截图，或把带前导零的编号从 CSV 转到 Excel。无需账号，文件内容留在本机。

![filekit 中文首页，搜索框下方按 PDF、图片、表格、文本与开发者工具分类](./docs/images/home-zh.png)

| 分类               | 可以做什么                                                                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| **PDF · 13**       | 转 Word、文字识别（OCR）、转文本、转图片、加水印、合并、拆分、提取页面、删除页面、旋转、排序、预览、图片转 PDF |
| **图片 · 6**       | 格式转换、压缩、裁剪、调整尺寸、旋转、加水印                                                                   |
| **表格 · 5**       | Excel 与 CSV 互转、Excel 与 JSON 互转、拆分工作表并打包为 ZIP                                                  |
| **文本与开发 · 6** | JSON 格式化与压缩、Base64 编解码、URL 编解码、逐行比较、去重                                                   |

<a name="scans-to-word"></a>

## 扫描件转 Word

这份[单页扫描报告](./docs/examples/scanned-report.pdf)只有一张图片，无法直接选中文字。转换后，可以在 Word 里逐格编辑这张 **4 行 × 3 列** 的表格，单独选中柱状图，或改写下方的图注。

![左侧是扫描原件，右侧是用 Word 修改并重开的文件，金额从 480.00 改为 490.00，合计从 640.00 改为 650.00，柱状图和图注都保留了](./docs/images/scan-to-word-zh.png)

### 用样例试一次

1. [启动 filekit](#run-locally)，搜索「PDF 转 Word」，拖入[扫描版 PDF](./docs/examples/scanned-report.pdf)。
2. 选择「可编辑正文与插图（推荐）」和「简体中文 + 英文」，点击「PDF 转 Word（DOCX）」并下载结果。
3. 用 Word 把「文档转换」的金额改为 `490.00`，再把合计改为 `650.00`。另存后重新打开，核对两处金额、中间的 `160.00` 和表格下的插图。

也可以直接打开[转换后的 DOCX](./docs/examples/scanned-report.docx)。下载件保留了修改前的金额，右图取自修改并重开后由 Microsoft Word 导出的页面局部。想比较有文字层的输入，可以试试[原始双页 PDF](./tests/fixtures/word-generated-report.pdf)。这些文件均为合成样例。

<details>
<summary>查看转换设置、逐页识别提示与下载结果</summary>

![推荐模式使用简体中文和英文识别扫描报告，右侧列出第 1 页的识别提示、模型置信度和 DOCX 下载按钮](./docs/images/word-zh.png)

图中的 92% 表示 OCR 模型对这一页的识别信心，不能当作文字准确率。请逐页核对姓名、金额、阅读顺序和图注。[查看 Word 编辑与保存实测](./docs/pdf-docx-word-validation.md)

</details>

<details>
<summary>编号开头的零、金额里的负号和小数点能保留吗？</summary>

用推荐模式和「简体中文 + 英文」转换这份[扫描明细表](./docs/examples/scan-ledger-zh.pdf)，或打开[未修改的 DOCX](./docs/examples/scan-ledger-zh.docx)。先核对王明的编号 `00482` 和金额 `1,250.00`，再看李华的 `-48.50` 是否仍在金额列。最后一行金额应为空白。

![左侧为扫描原件，右侧是重开后的 Word 副本。王明的编号改为 00483，李华的金额改为 -42.50，张文的空白格填入 0.00](./docs/images/ledger-zh.png)

表格里的编号和金额以文字保存。识别结果有冲突时，工具会保留整页识别的文字，并提示核对相应页。重要数字请对照原件逐格确认。[查看中英文 Word 实测](./docs/pdf-docx-word-validation.md#scan-ledger)

</details>

<details>
<summary>框线有细小断点，还能逐格编辑吗？查看中文样例</summary>

这张[扫描表格](./docs/examples/scan-table-zh-gaps.pdf)的横线和竖线各断了 2 像素。可以选用推荐模式和「简体中文 + 英文」自行转换，也可以直接打开[转换后的 DOCX](./docs/examples/scan-table-zh-gaps.docx)。把设计负责人从「王明」改为「赵敏」，再在「测试」一行的空白格填上「已通过」。右图是另存并重开后由 Word 导出的页面局部。

![左侧放大了扫描表格中两处各 2 像素的断点。右侧 Word 表格保留 4 行 3 列，负责人为赵敏，测试状态为「已通过」](./docs/images/table-gaps-zh.png)

</details>

<details>
<summary>扫描时纸张放歪了，表格还能改吗？查看倾斜 1.2° 的中文样例</summary>

这份[扫描版 PDF](./docs/examples/scan-table-zh-skew.pdf)整页向左倾斜 1.2°。直接选择推荐模式和「简体中文 + 英文」转换，无需手动旋转。打开[未修改的 DOCX](./docs/examples/scan-table-zh-skew.docx)，把「设计」一行的负责人从「王明」改为「赵敏」，在「测试」右侧的空白状态格填入「已通过」。[查看中英文 Word 实测记录](./docs/pdf-docx-word-validation.md#scan-skew)

![左侧为倾斜的扫描原件，右侧是另存重开后的 Word 表格，赵敏在第二列，已通过在第三列](./docs/images/table-skew-zh.png)

</details>

### 怎样选择 Word 模式

| 你的需求             | 在界面中选择                 | 导出效果                                                                           |
| -------------------- | ---------------------------- | ---------------------------------------------------------------------------------- |
| 继续写报告、改表格   | **可编辑正文与插图（推荐）** | 优先使用可见原文，必要时在本机识别。正文、表格和行内图片会重新排版，页数可能改变。 |
| 让文字尽量留在原位   | 保留排版 · 定位文字框        | 文字框覆盖在图形背景上，表格线留在背景中。                                         |
| 连续编辑多栏正文     | 便于编辑 · 正文与基础表格    | 按阅读顺序重排，文字页省略插图。扫描页保留为整页图片。                             |
| 保留整页外观         | 保留外观 · 整页图片          | 每页嵌入一张 PNG，无法直接编辑或搜索其中的字。                                     |
| 在扫描底图上修改文字 | OCR 保留图形（扫描件）       | 只替换能从底图分离的字，复杂背景上的文字可能仍在图片中。                           |
| 只要扫描件中的字     | OCR 文字                     | 近似保留文字位置和字号，省略底图、照片和表格线。                                   |

**表格与插图的适用范围**

- 有文字层的规则表格可以保留空白格和横向、纵向合并格。扫描件以浅色纸面上单张清晰的表格效果较好。推荐模式可尝试恢复框线有细小断点的端正表格，或框线完整、轻微倾斜的表格（估计倾角 0.4° 至 2°）。交点缺失、长段断线、透视变形、合并格或旁文都可能影响分格。
- 推荐模式能把扫描件中部分独立的多色矩形图表保存为 PNG。图表数据无法直接编辑。白底图、单色图，以及紧挨文字或表格的图可能遗漏。
- 遇到遮挡、裁剪或图层导致文字可见性不确定时，推荐模式识别渲染后的页面。「保留排版」和「便于编辑」可能改为保留整页图片。请留意转换后的页码提示。

<a name="more-examples"></a>

## 更多示例

### 只给 PDF 首页加水印

在「PDF 加水印」中选取[双页报告](./tests/fixtures/word-generated-report.pdf)，页码填 `1`，输入「内部评审」。示例采用 32 磅、36% 不透明度和 32° 倾角平铺。切到第 2 页就能检查未加印的原页。

![PDF 水印工具左侧设置页码、颜色、字号、角度和不透明度，右侧预览首页平铺水印并提供下载](./docs/images/watermark-zh.png)

水印叠加在原有内容之上，底下的文字仍然存在。请勿用它遮盖敏感信息。[查看水印设置与限制](./docs/pdf-watermark.md)

### 压缩一张网页截图

将首页截图拖入「图片压缩」，选择 WebP，质量设为 82%。这张截图从 **86 KB 缩至 22 KB**。下载前可以对照原图检查小字和图标，其他图片的压缩幅度会有差异。

![图片压缩工具并排预览 86 KB 的原始 PNG 和 22 KB 的 WebP](./docs/images/image-zh.png)

<details>
<summary><strong>CSV 转 Excel</strong> · 保留编号 001 和金额 480.00</summary>

CSV 按文本导入，保留前导零、日期样式和小数末尾的零。如果旧版中文 CSV 显示乱码，可以把输入编码从 UTF-8 切换为 GB18030 / GBK。

```csv
ID,Item,Count,Cost
001,Documents,12,480.00
002,Images,8,160.00
```

![项目清单 CSV 以 UTF-8 导入，处理完成后已下载一个 Excel 文件](./docs/images/sheet-zh.png)

从 Excel 导出 CSV 或 JSON 时，读取首张工作表的显示值。CSV 使用带 BOM 的 UTF-8，并保护看起来像公式的文本。JSON 转 Excel 接受扁平记录，嵌套对象或数组需先展开。

</details>

<details>
<summary><strong>文本比较</strong> · 找出报告里改过的两行和新增的一行</summary>

把两版报告分别粘贴到「原文」和「修改后」。每行替换会显示一次删除和一次新增，所以本例统计为 `+3 / -2`。可以复制差异，或下载 TXT 存档。

![文本比较用红色标出两行删除内容，用绿色标出三行新增内容，并提供复制与下载按钮](./docs/images/diff-zh.png)

</details>

<a name="run-locally"></a>

## 本地运行

使用 Node.js 22.13 或更高版本及 npm。在终端运行以下命令，打开终端显示的本地地址。

```bash
git clone https://github.com/lazySir/Universal-File-Toolkit.git
cd Universal-File-Toolkit
npm ci
npm run dev
```

安装依赖时需要访问 npm 仓库和 `cdn.sheetjs.com`。应用运行时从自己的站点按需加载 PDF.js、OCR 引擎和语言模型，首次使用需能访问这些资源。无需安装 Office 或浏览器插件。

**文件在哪里处理？** Vue 3 和 TypeScript 构建的静态网页在浏览器里读取文件，用 Worker 执行 PDF 操作、表格解析和文字识别等任务，再由浏览器生成下载。应用没有上传接口、数据库或云端转换服务。界面支持简体中文、英文、浅色和深色主题，也可在手机上使用。

### 文件与页数限制

通常每个文件上限为 50 MB。页码可以填 `1-3, 5`，留空表示全部。大文档可分段转换，复杂文件仍可能超出浏览器内存。

| 操作       | 限制与提示                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------- |
| PDF 转换   | 源文件最多 1,000 页。Word 或图片每次最多选 50 页，普通 TXT 最多选 100 页。Word 的单页宽、高均不能超过 22 英寸。 |
| 文字识别   | 推荐 Word 模式只统计实际需要识别的页，最多 10 页。两种显式 OCR 模式和启用 OCR 的 TXT 每次最多选 10 页。         |
| PDF 转文本 | 默认提取原文字层，可能含页面上看不见的字。开启 OCR 后只识别缺少文字层的页。                                     |
| 图片       | 输入支持 PNG、JPEG、WebP、GIF 和 BMP，最多 4,000 万像素。GIF 仅导出首帧。图片转 PDF 接受 PNG 和 JPEG。          |
| 表格       | 最多 100 个工作表，每张最多 10 万行，总计 100 万个单元格。工作簿解压后最多 128 MB。                             |

<a name="testing-and-deployment"></a>

## 测试与部署

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
npx playwright install chromium
npm run test:e2e
npm run build
npm run preview
```

浏览器测试会实际转换 PDF、执行中英文 OCR、下载并检查 DOCX 和 Excel，也会检查移动端布局。Word 桌面版的打开、修改和重开结果单独记录在[验收文档](./docs/pdf-docx-word-validation.md)中。

将完整的 `dist/` 发布到静态站点根目录，保留 `ocr/`、`pdfjs/` 和许可文件。将 `/tools/*` 和 `/category/*` 的前端路由回退到 `index.html`，让直接访问和刷新都能打开对应工具。用 `npm run preview` 检查构建结果。

[转换原理与验证](./docs/pdf-conversion.md) · [迭代路线](./docs/pdf-docx-roadmap.md) · [实现依据](./docs/pdf-docx-research.md) · [样例来源](./tests/fixtures/README.md) · [第三方声明](./THIRD_PARTY_NOTICES.md)
