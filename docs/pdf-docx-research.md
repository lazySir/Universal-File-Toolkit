# PDF → DOCX 开源研究与实施依据

研究记录始于 2026-12-12，2026-12-14 补充了有框线表格、合并单元格和扫描表格的验证。目标是提升本地浏览器转换的可编辑性、内容完整性和结构质量。以下结论基于官方仓库的固定提交及实际源码。当前没有将研究项目的源码复制进生产代码。

## 第一阶段决策

保留现有定位文本框和整页图像输出，新增“便于编辑”的输出路径：阅读顺序 → 文档块 → Word 段落 / 基础原生表格。页面提取、排版推断、DOCX 序列化分离。第一阶段只接受重复行、稳定对齐及数字列等充分证据的基础表格；歧义内容保留为段落，不把所有多栏文字变成表格。扫描页仍使用现有 OCR 或图像回退。

## 候选与取舍

| 项目与固定提交                                                                                                | 许可证及维护证据                                                                                                                                                                                                                                                                 | 已读源码 / 可借鉴点                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 当前适配判断                                                                                                               |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| [Artifex pdf2docx](https://github.com/ArtifexSoftware/pdf2docx/tree/3e1c2319d6a3fbf2ae4d46c3ab734b7fc87bd9b4) | [MIT](https://github.com/ArtifexSoftware/pdf2docx/blob/3e1c2319d6a3fbf2ae4d46c3ab734b7fc87bd9b4/LICENSE)；[README](https://github.com/ArtifexSoftware/pdf2docx/blob/3e1c2319d6a3fbf2ae4d46c3ab734b7fc87bd9b4/README.md) 明确 Artifex 不再主动维护。所核对提交日期为 2026-05-01。 | [Layout.py](https://github.com/ArtifexSoftware/pdf2docx/blob/3e1c2319d6a3fbf2ae4d46c3ab734b7fc87bd9b4/pdf2docx/layout/Layout.py) 将结构分析分为表格、段落和单元格子布局；[Blocks.py](https://github.com/ArtifexSoftware/pdf2docx/blob/3e1c2319d6a3fbf2ae4d46c3ab734b7fc87bd9b4/pdf2docx/layout/Blocks.py) 根据行距与剩余空白合并/拆分文本块；[TextBlock.py](https://github.com/ArtifexSoftware/pdf2docx/blob/3e1c2319d6a3fbf2ae4d46c3ab734b7fc87bd9b4/pdf2docx/text/TextBlock.py) 计算对齐、缩进与行距。 | 适合借鉴分层设计和几何证据；Python / PyMuPDF 依赖不能直接放入当前浏览器。仓库许可不等于所有运行依赖许可。                  |
| [pdfplumber](https://github.com/jsvine/pdfplumber/tree/af4c1b149d736e876197c345a6b0378d17b3d189)              | [MIT](https://github.com/jsvine/pdfplumber/blob/af4c1b149d736e876197c345a6b0378d17b3d189/LICENSE.txt)；所核对提交日期为 2026-11-20。                                                                                                                                             | [table.py](https://github.com/jsvine/pdfplumber/blob/af4c1b149d736e876197c345a6b0378d17b3d189/pdfplumber/table.py) 将边线归并、端点容差、交点、矩形单元格、连通表格分成独立步骤，也有由文字对齐产生虚拟边线的路径。                                                                                                                                                                                                                                                                                      | 已借鉴边线归并和交点检测。浏览器实现使用 PDF.js 路径，另行验证闭合网格和矩形合并。                                         |
| [docx](https://github.com/dolanmiu/docx/tree/9b02c6f0a994163eee602ff79a8458a9530f4100)                        | [MIT](https://github.com/dolanmiu/docx/blob/9b02c6f0a994163eee602ff79a8458a9530f4100/LICENSE)；所核对提交日期为 2026-12-05；[README](https://github.com/dolanmiu/docx/blob/9b02c6f0a994163eee602ff79a8458a9530f4100/README.md) 提供浏览器使用入口。                              | [table.ts](https://github.com/dolanmiu/docx/blob/9b02c6f0a994163eee602ff79a8458a9530f4100/src/file/table/table.ts) 处理明确列宽、表宽和单元格宽度；[table-cell.ts](https://github.com/dolanmiu/docx/blob/9b02c6f0a994163eee602ff79a8458a9530f4100/src/file/table/table-cell/table-cell.ts) 保证每格以段落结束。                                                                                                                                                                                          | TypeScript 与当前环境匹配，但当前已有轻量 OpenXML 输出，无需为基础段落表格立即替换打包器。借鉴兼容性约束并针对 Word 验证。 |
| [PDF.js](https://github.com/mozilla/pdf.js/tree/d7e0eed1287350acd99860c6c01277102750757a)                     | [Apache-2.0](https://github.com/mozilla/pdf.js/blob/d7e0eed1287350acd99860c6c01277102750757a/LICENSE)；读取时仓库仍有 2026-12-11 的文字方向修复。这里只记录研究提交，不自动升级当前锁定依赖。                                                                                    | [evaluator.js](https://github.com/mozilla/pdf.js/blob/d7e0eed1287350acd99860c6c01277102750757a/src/core/evaluator.js) 和[文字方向修复](https://github.com/mozilla/pdf.js/commit/bd6eb51fe7c0f6b7547276c95b8f842985ec0b26) 提醒提取的片段方向、字体度量与渲染信息需要独立保留。                                                                                                                                                                                                                           | 继续作为已有解析/渲染底座；它不负责恢复 Word 段落或表格语义。不能仅升级解析器就宣称解决 DOCX 结构问题。                    |

额外考察了 [displaynone/pdf2docx](https://github.com/displaynone/pdf2docx/tree/459929ea84ec5f879700c2a036eeda06900c8a68)：其 [Node 脚本](https://github.com/displaynone/pdf2docx/blob/459929ea84ec5f879700c2a036eeda06900c8a68/pdf2docx.mjs) 采用 PDF.js + docx，并用行距、缩进与字体变化恢复段落。核对提交为 2026-02-10 的首个提交，未发现根目录 LICENSE，不能据此认定允许复制。其按句号决定跨行拼接、自动删除连字符等策略也不宜直接用于中英文混合材料。本项目只将它作为方案对比，不采用代码。

## 立即落地的两项

1. **真实段落输出。** 使用现有阅读顺序，按栏内横向范围、相邻行距、缩进及字体变化推断段落；保留原始 run 的中文、字号、粗斜体与颜色。不要仅凭句号或句尾连字符删除源字符。低置信度时单独输出行，优先保证内容不丢失。
2. **基础原生表格。** 在尚未收集可靠边线时，只接受多行重复的格间空隙、稳定左/右对齐和紧凑数字列等组合证据。明确列宽、表宽、单元格宽度，表格检测失败时退回段落；与多栏正文用反例测试区分。

pdf2docx 的 [TablesConstructor.py](https://github.com/ArtifexSoftware/pdf2docx/blob/3e1c2319d6a3fbf2ae4d46c3ab734b7fc87bd9b4/pdf2docx/table/TablesConstructor.py) 区分显式边框表格与无边框表格。本项目也分别处理两种证据，跨页表头和图文绕排仍需后续验证。

## OpenXML 官方依据及兼容性要求

- [WordprocessingML 文档结构](https://learn.microsoft.com/en-us/office/open-xml/word/structure-of-a-wordprocessingml-document)：普通可编辑文字采用文档正文中的段落、run 与文本元素。
- [段落处理](https://learn.microsoft.com/en-us/office/open-xml/word/working-with-paragraphs)：`w:p` 承载段落，段落属性与 run 属性分开。
- [表格处理](https://learn.microsoft.com/en-us/office/open-xml/word/working-with-wordprocessingml-tables)：`w:tbl` 配置 `tblPr`、`tblGrid`，再组织 `tr` / `tc`。
- [TableGrid](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.wordprocessing.tablegrid?view=openxml-3.0.1)：网格列作为表格结构的一部分。结合 docx 的实际兼容代码，显式提供 `tblW`、`gridCol` 与各格 `tcW`；固定布局也须经真实应用检查。每个单元格至少包含段落并以 `w:p` 结束。

这些文档用于核对格式结构，不能替代 Word / LibreOffice 的实际打开和编辑检查。

## 2026-12-12：裁剪与图层可见性续轮

本轮核对的是当前实际安装的 PDF.js 6.5.438，构建标识 `0a4153349`，没有升级依赖。[固定版本 canvas.js](https://github.com/mozilla/pdf.js/blob/0a4153349/src/display/canvas.js) 的 `clip` / `eoClip` 先设置待消费的裁剪路径；`consumePath` 实际应用普通或 even-odd clip；`paintFormXObjectBegin` 保存图形状态并以 Form BBox 裁剪，结束时恢复；`beginGroup` / `endGroup` 也拥有图形状态及独立合成面。`beginMarkedContentProps` 只有在 `OC` 标签时查询可选内容配置，且其嵌套与图形状态分开；`beginAnnotation` 重设图形状态，应用批注矩形及变换后绘制外观。这些约束不会自动变成可编辑 Word 文字的属性。

以当前解析器运行生成的反例，路径裁剪、默认 OFF OCG 和 Form BBox 外的完整文字均仍出现在 `getTextContent()` 中；批注外观覆盖正文时，抽取同样保留原字符串。因此采用独立的可见性风险检查，遇受约束文字或批注外观时保留整页渲染并给出页码，不尝试从提取字符串猜测最终可见部分。恢复后的普通正文和非 `OC` 标签继续允许编辑。可选内容一律保守处理，包括默认可见图层；暂不实现 OCG/OCMD 策略求值。

完整回归还发现 Chromium 普通中文 PDF 自带覆盖全纸面的 `W*`，一律拒绝 clip 会失去正常编辑能力。本轮核对固定源码的 `DrawOPS` 和 `constructPath` 打包结构，仅放行 `M/L/L/L/Z` 构成的唯一闭合矩形，并要求当前 viewport × CTM 将它映为覆盖整张页面的轴对齐矩形。只读取 `minMax` 会误放行多子路径孔洞、曲线或斜边，因此它不作为安全证据。待应用路径与活动裁剪分开，变换在路径消费时固定，安全矩形不能撤销既有危险裁剪。仅借鉴渲染边界和状态语义，没有复制 PDF.js 源码。许可证继续沿用既有 Apache-2.0 记录。

这一阶段的填充图形和图片检测尚未覆盖任意粗描边。后续先对文字之后的描边保守回退，再针对能够证明范围的简单路径缩小回退范围。

## 2026-12-14 有框线表格与 Word 单元格合并

**边线归并与表格顺序。** 核对 pdfplumber 的 MIT 许可提交 `af4c1b149d736e876197c345a6b0378d17b3d189`。其中 [table.py](https://github.com/jsvine/pdfplumber/blob/af4c1b149d736e876197c345a6b0378d17b3d189/pdfplumber/table.py) 分步处理对齐、共线片段拼接、交点、矩形单元格和连通表格。[问题 #336](https://github.com/jsvine/pdfplumber/issues/336) 及 [test_table.py 的 test_order](https://github.com/jsvine/pdfplumber/blob/af4c1b149d736e876197c345a6b0378d17b3d189/tests/test_table.py) 提醒我们单独检查同页多张表的顺序。本项目按相交边线分组，再逐段检查外框、分隔线和矩形合并区域，按顶边排序。对并排正文、跨线文字和不完整分隔线保留文字排版路径。没有引入 Python 依赖，也没有用临近文字补造框线。

**线条的绘制范围。** 核对本机 PDF.js 6.5.438 与[对应构建的 canvas.js](https://github.com/mozilla/pdf.js/blob/0a4153349/src/display/canvas.js) 中的 `constructPath`、`getScaleForStroking` 和 `rescaleAndStroke`。路径坐标的极值不足以表示线宽和端点。对独立横竖线和闭合矩形，转换器按显示坐标展开每条边，给文字保留字体外延余量。曲线、未证实的变换、遮字粗线继续按可见像素处理。另行检查后画的白色覆盖、填充和图片，避免把已被盖住的线段作为网格依据。边线拼接使用的 0.75 点容差只用于结构推断，不放宽文字可见性判断。

**Word 兼容性。** 按微软 [GridSpan](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.wordprocessing.gridspan?view=openxml-3.0.1) 和 [VerticalMerge](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.wordprocessing.verticalmerge?view=openxml-3.0.1) 的定义，跨列单元格写入所占网格列数，跨行合并的起始格和续格占用相同的列。只在起始格写入文字。实测 Word 会把两个相邻的 `w:tbl` 连成一张表，加入一个空段落后才读出两张独立表。详见 [Word 验收记录](./pdf-docx-word-validation.md)。

## 2026-12-14 扫描网格与局部文字识别

**网格与文字分开处理。** Tesseract 的 [ImproveQuality.md 表格章节](https://github.com/tesseract-ocr/tessdoc/blob/ae096492de72820d6204b9310e45124ded9c8cd4/ImproveQuality.md#tables-recognition) 和[问题 #1714](https://github.com/tesseract-ocr/tesseract/issues/1714) 讨论了表格的区域切分与结构提取。原有整页识别在英文样例中把边框读成了 `EEE`，只找到了部分表内文字。中文样例仅留下标题与页尾。由 Word 报告生成的图片页保留了多行数字，但首个表头只读出「项」。三份都没有生成可用的 Word 表格。

**可见框线。** OpenCV 4.12.0 的[方向性形态学示例](https://github.com/opencv/opencv/blob/49486f61fb25722cbcf586b7f4320921d46fb38e/samples/python/tutorial_code/imgProc/morph_lines_detection/morph_lines_detection.py) 分别使用横向和纵向结构元素提取线条，许可为 [Apache-2.0](https://github.com/opencv/opencv/blob/49486f61fb25722cbcf586b7f4320921d46fb38e/LICENSE)。这里用 TypeScript 独立实现两个方向的连续像素扫描，要求各方向的分隔线完整贯通，拒绝接触文字的线条。Word 样例的细边缘带有抗锯齿灰色，按 RGB 各通道上限 160 检查时，交点会短一个像素。将阈值改为 205 后可以识别该网格。只在白底副本中复制各格内部的像素，保留完整原图供整页识别。没有引入 OpenCV 或 Python 运行时。

**识别协议。** 已核对 Tesseract.js 7.0.0 的 [worker 实现](https://github.com/naptha/tesseract.js/blob/42eae669e4b3a66429d8516f078912cc747a89df/src/worker-script/index.js)、[块数据导出](https://github.com/naptha/tesseract.js/blob/42eae669e4b3a66429d8516f078912cc747a89df/src/worker-script/utils/dump.js)、[识别测试](https://github.com/naptha/tesseract.js/blob/42eae669e4b3a66429d8516f078912cc747a89df/tests/recognize.test.mjs) 和 [Apache-2.0 许可](https://github.com/naptha/tesseract.js/blob/42eae669e4b3a66429d8516f078912cc747a89df/LICENSE.md)。当前 worker 可以按任务保存与恢复识别参数，指定矩形，并返回带词和字符信息的嵌套块。最初的浏览器适配器只在表格裁图时保留并校验词框。后续的分列检查扩展到了有候选表格的整页，整页分割设置保持不变。失败时释放 worker，避免后续页继承异常状态。未升级依赖或复制上游代码。

**分区方式对照。** 使用本地模型识别去线后的表格，自动分区（PSM 3）漏掉一项中文状态。稀疏文字（PSM 11）读出了基础样例中的词，但在补充数字样例中漏掉 `3`，在报告中漏掉 `8`。单块模式（PSM 6）在这组样例中保留了行和数字，词框能把同一行拆到不同单元格。最终先用 PSM 3 读取整页，再用一次 PSM 6 读取有网格证据的裁图，避免按单元格逐次调用。核对时保留已读词序，允许「项」补为「项目」，数字冲突时退回整页结果。格内有字迹且读到文字，只能证明该格有识别结果，仍可能漏字。

**旁文反例。** 表格右侧另有三行说明时，整页模型置信度为 95，仍漏读了中间一行 `Contact Sam`。本机单独识别右侧矩形和两行之间的空隙均读出了缺行。实际实现遇到这种明确的旁文空隙时，把额外一次识别用于空隙，仅接受框内的一行高置信度文字。该页不采用扫描网格，保留原先的识别行并提示核对。参见[验收结果](./pdf-conversion.md#verification)。

## 2026-12-15 从扫描页的可见像素提取插图

**图像来源。** 本机安装的 PDF.js 6.5.438 对应构建 `0a4153349`。核对[该版本的 canvas.js](https://github.com/mozilla/pdf.js/blob/0a4153349/src/display/canvas.js) 中的 `paintImageXObject`、`paintInlineImageXObject` 和 `endDrawing` 后，选择在页面渲染完成时读取像素。原图绘制后，页面还可以继续绘制覆盖物。若直接从 PDF 图像对象取图，导出的图片可能包含页面上已经被遮住的内容。这里复用 OCR 所见的同一张页面图，无需再识别一次。算法用 TypeScript 独立实现，没有复制上游源码或增加依赖。PDF.js 的[许可为 Apache-2.0](https://github.com/mozilla/pdf.js/blob/0a4153349/LICENSE)。

**如何区分插图和旁文。** [扫描报告](./examples/scanned-report.pdf)的柱状图有一整块浅蓝底色，与前后文字间存在空白行。先以空白行分段，再核对候选矩形的留白、长宽、像素密度和不同主色的连续长度。单看总密度时，一小块旁文或两张图之间的窄白缝都可能落进同一张裁图。增加逐行和逐列至少一半的覆盖要求后，两项反例均被跳过。任一识别结果中的文字行或候选网格与图块处在同一高度时，也放弃该图块。这一判断会漏掉部分白底或带标签的图表。

**遮挡验证。** [浏览器测试](../tests/pdf-editable-body.spec.ts)在同一张扫描页上放置两张图。第一张被白色矩形完全盖住，第二张的最后一根柱子被涂黑。下载件只包含第二张图，取样确认覆盖区域仍为黑色。另一个测试核对报告的浅蓝底板、三根柱子的颜色及图文顺序。[单元测试](../src/lib/scanned-figures.test.ts)另行覆盖透明像素、页边、窄缝、候选上限和取消。

## 扫描表格的细小断点与边框误读

**复现。** 在两份清晰的中英文扫描表格中，分别擦掉第三行第二格上方和左侧的两小段框线。每段沿线长 2 像素，线宽 4 像素，每页只改动 16 个像素。此前两个下载件都没有表格，中文只剩标题与页尾，英文表内只读出 `EE` 和 `Testing`。

**断点处理。** 复核了 pdfplumber 固定提交的 [join_edge_group 和 merge_edges](https://github.com/jsvine/pdfplumber/blob/af4c1b149d736e876197c345a6b0378d17b3d189/pdfplumber/table.py)、[容差测试](https://github.com/jsvine/pdfplumber/blob/af4c1b149d736e876197c345a6b0378d17b3d189/tests/test_table.py)及 [MIT 许可](https://github.com/jsvine/pdfplumber/blob/af4c1b149d736e876197c345a6b0378d17b3d189/LICENSE.txt)。共线片段可以按距离拼接。扫描页还需要核对断点颜色、实际尺寸和交点。这里用 TypeScript 独立实现，在横向和纵向分别按页面比例换算，缺口最长 3 像素且不超过 1 磅，两端各需至少 16 个连续深色像素。只记录框线位置，原始像素保持不变。没有增加依赖。

**两次识别的冲突。** [英文样例](./examples/scan-table-en-gaps.pdf)的整页识别把第二行第一格读成 `EE`，置信度为 33。识别框从 `(104, 374)` 延伸到 `(630, 533)`，包住上下边框和右边框。去线后同一格只有一个词 `Design`，置信度为 96。末尾字母右边有一列浅色抗锯齿像素，紧挨着词框内的深色笔画。逐像素核对时只允许这种紧贴笔画、宽 1 像素的浅色边缘。独立色点、深色残笔、相邻行字迹和数字冲突均会阻止替换。

**反例。** 原先横跨表宽九成的低置信度行可能跳过姓名。现在先按顺序核对原读文字，只有重复的特定边框字符才会进入例外判断。跨行、仅覆盖一个宽单元格、含姓名或占位符的反例均保留整页结果。[集成测试](../src/lib/pdf-conversion.test.ts)还验证了断线表格中姓名冲突时，原姓名只输出一次，转换结果包含该页的复核提示。

## 轻微倾斜的扫描表格

把同一张表的英文版顺时针转 1.5°，中文版逆时针转 1.2°。原来的检测要求线条与像素行列对齐，两份文件都没能建表。表内英文只剩 `Testing` 和 `Support`，中文只剩表外的标题和页尾。原件与结果见[Word 验收记录](./pdf-docx-word-validation.md#scan-skew)。

参考 Leptonica 1.85.0 的[倾角搜索](https://github.com/DanBloomberg/leptonica/blob/63aef18d98432b8582a1565e241f7bd2ee9cc8d9/src/skew.c)、[回归程序](https://github.com/DanBloomberg/leptonica/blob/63aef18d98432b8582a1565e241f7bd2ee9cc8d9/prog/skew_reg.c)和[许可](https://github.com/DanBloomberg/leptonica/blob/63aef18d98432b8582a1565e241f7bd2ee9cc8d9/leptonica-license.txt)。上游比较不同剪切角度下的行投影差分。这里的表格有两组互相垂直的长线，可以直接用框线估计旋转角。项目独立实现了 TypeScript 检测器，没有移植上游代码或增加依赖。

推荐模式先尝试端正网格。在整页扫描件中没有找到端正网格时，沿两轴每隔 4 像素记录窄线中心，以加权最小二乘拟合共同斜率。仅处理估计倾角绝对值在 0.4° 至 2° 的候选。逐线核对斜率和交点，检查线芯与外缘空白，再按原有预算对表格局部采样。整页文字框映射到校正后的坐标系，旁文和插图在原页上按旋转后的包围盒检查。倾斜表格不使用端正表格的边框误读例外。

第一次测试 150 种角度和线宽组合时有 4 种失败。交点边缘的抗锯齿可能使一次采样变宽，或让一条线分成两段。现在仅在另一方向有对应交点时允许局部变宽，合并校正后边界完全一致的线段，仍逐像素检查贯穿各交点的线芯。复测 150 种组合，网格和空白格位置均正确。这一组仅验证几何结构。文字识别与 Word 编辑另用两份中英文样例检验。

## 扫描明细表的分列与金额

**行文相同也会错列。** 固定输入中，整页识别得到两格 `Alice Chen` 和 `Li`，去线后的结果为 `Alice` 和 `Chen Li`。按行比对会接受这个结果。复核了 Tesseract.js 7.0.0 的[词框定义](https://github.com/naptha/tesseract.js/blob/42eae669e4b3a66429d8516f078912cc747a89df/src/index.d.ts)、[块输出](https://github.com/naptha/tesseract.js/blob/42eae669e4b3a66429d8516f078912cc747a89df/src/worker-script/utils/dump.js)和[嵌套识别测试](https://github.com/naptha/tesseract.js/blob/42eae669e4b3a66429d8516f078912cc747a89df/tests/recognize.test.mjs)。现有本地引擎已返回整页词框，沿用原有 Apache-2.0 依赖，无需额外识别。仅在有候选网格的页面解析这些词框，按框线把词归到对应格内检查，再核对整行。跨线的词只参加整行检查。词框数据损坏或超限时保留原始行并放弃建表。

**符号和间距。** 在[中文扫描明细](./examples/scan-ledger-zh.pdf)中，去线识别把 `1,250.00` 拆成 `1,`、`250.` 和 `00`，两处间隔各 16 像素。识别出的 `—48.` 置信度只有 53，原图中短横宽 21 像素、高 2 像素，数字高约 31 像素。现在只在同一格同一行内，按标点、字距与两位小数格式合并分段。识别出的前导长横还要核对原图中的笔画长度、厚度、位置和间隔。转换保留原置信度。单测另覆盖长横、普通文字、相隔较远的数字、重复姓名和跨列标点。两次识别若在数字、符号或归属上冲突，会回退到整页结果。详见[编辑与另存检查](./pdf-docx-word-validation.md#scan-ledger)。

## 持续迭代的完成标准

每轮选择一个可复现失败样例，先保存原文件、期望内容和结构，再研究对应开源实现。记录仓库、提交、文件、许可和实际采用的思路；直接复用代码时单独记录出处并保留所需声明。

验收分开评估：文本内容保留、阅读顺序、段落/表格可编辑性、页面数量及尺寸、视觉差异、时间/内存与取消行为。至少保留多栏、右对齐数字表、中文混排、图片及扫描页反例；不能用 DOCX ZIP/XML 合法性替代结构或视觉质量。研究与实现文档需明确哪些结果已验证、哪些仍是目标。
