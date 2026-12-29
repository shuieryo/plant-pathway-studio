# 🌿 PlantPath v2.0 — 植物生物学文献调控通路与拟南芥多维基因工作台

专为植物生物学文献阅读、信号调控网络梳理与基因功能速查设计的一体化科研工具套件，包含 **Obsidian 原生交互式白板与内嵌插件（`.ppath`）**、**零依赖独立网页版**、**Obsidian DataviewJS 嵌入脚本** 以及本地 **AtGeneAtlas 拟南芥基因与多器官单细胞图谱后端**。

---

## ✨ 核心特性

### 1. 植物生物学专属调控语法、修饰态与生化机理标注
支持链式输入、中文全角标点，自动识别基因 / 转录因子 / 激素 / 环境信号 / 表型类别，并原生支持**翻译后修饰（PTM）角标**、**亚细胞定位**与**调控边生化机理**：

| 语法示例 | 视觉样式 | 生物学含义 |
|---|---|---|
| `A -> B` / `A -.> B` | 实线 / 虚线 + 箭头 | 直接 / 间接促进 |
| `A -\| B` / `A -.\| B` | 实线 / 虚线 + 横杠头 (T-bar) | 直接 / 间接抑制 |
| `A <-> B` / `A \|-\| B` | 双箭头 / 双横杠 | 双向促进 / 相互拮抗 |
| `A \|-> B` / `A <-\| B` | 横杠 + 箭头 | 双向负反馈（如 `WUS \|-> CLV3`） |
| `A -?- B` / `A ->? B` | 中间带 `?` | 未知关系 / 疑似待验证 |
| `BZR1 [+P] @细胞质` | 节点右上角彩色修饰徽章 | 蛋白修饰与状态（`+P` 磷酸化、`+Ub` 泛素化、`+Me`、`+Ac`、`+SUMO`、`⊗` 降解态）及亚细胞区室标记 |
| `BIN2 -\| BZR1 \| +P [文献: He2002 \| 生化]` | 边中点机理胶囊 + 文献溯源 | 标注调控生化机理（`+P` 磷酸化、`-P` 去磷酸化、`+Ub`、`⇢转位`、`ChIP` 直结合等）与文献证据来源 |

### 2. 7 种拓扑引擎、亚细胞分层泳道与 B 样条避障路由
- **7 种智能排版引擎**：
  - **🧬 亚细胞分层泳道（`Subcellular Swimlanes`）**：按 `胞外/细胞壁 → 质膜 → 细胞质 → 叶绿体/线粒体 → 细胞核 → 生理表型` 自动分层排布跨膜与入核信号转导路径（可自动结合 AtGeneAtlas 亚细胞定位注释推断）；
  - **🎯 3 级中心聚焦排版（`Focus-Centric`）**：支持 `★ 1级` / `★★ 2级` / `★★★ 主核` 三级聚焦重点（快捷键 `H` 循环升级、`🔦 聚焦` 聚光灯高亮），单中心自动锚定 `(0, 0)`，多中心智能形成局部子中心与内外环层级；
  - 以及垂直层级 (`TB`)、横向通路 (`LR`)、核心放射 (`Radial`)、环形反馈 (`Circular`) 与力导向 (`Force`)。
- **跨层虚拟路径点 B 样条路由 & 智能标签避障**：基于 Sugiyama 跨层 dummy 路径点生成 `Catmull-Rom → Cubic Bézier` 平滑曲线，自动绕开中间阻挡节点，边标签智能避让节点、蛋白复合体顶栏与区块标题。
- **60 FPS 增量式 DOM 渲染**：拖拽节点、蛋白复合体或区块时采用 `requestAnimationFrame` 原地增量更新 SVG 坐标与关联曲线，零全量 DOM 重建，百节点级复杂调控网络依然丝滑响应。

### 3. 多区块模块化、蛋白复合体粘合与高频键盘流
- **独立网络区块（`@区块`）与宏观关系（`@区块关系`）**：在同一张画布上拆分不同信号模块（可命名、备注、折叠成卡片），并支持可视化区块间的整体调控关系；同名因子默认在各区块独立展示，需要展示串扰时可一键合并为**跨区块共享桥接节点**。
- **🧩 蛋白复合体粘合（`@复合体`）**：将互作因子（如 `BRI1 + BAK1`、`SCF + TIR1`、`MYB + bHLH + WD40`）紧贴粘合为带统一包络壳的复合体，支持横向并排 / 纵向叠放与整体刚体排版联动。
- **橡皮筋框选与快捷键工作流**：
  - **框选多选**（工具栏 `⬚ 框选`、`Alt + 拖拽` 或 `Ctrl/Shift + 点击`）：弹出悬浮批处理条，支持一键粘合复合体、对齐分布、批量设聚焦与移入区块；
  - **快捷键 `G`**：框选 2 个及以上因子后按 `G` 一键粘合成蛋白复合体；
  - **快捷键 `Ctrl + F`**：画布内浮动基因搜索框，回车自动平滑平移缩放并高亮聚焦目标因子；
  - **📸 视图快照**：一键保存当前节点布局、聚焦状态与高亮视角，阅读汇报时随时一键切换不同通路视角。

### 4. 文献溯源图层与多文献调控冲突检测
- **📚 文献溯源面板**：支持管理多篇参考文献并将调控边归属到具体文献与证据等级（遗传证据 / 生化互作 / ChIP 直结合 / 转录组推断），点击单篇文献即可聚光灯高亮该论文报道的子网络。
- **⚡ 调控冲突自动检测**：当不同文献对同一对因子报道了相反调控方向（如文献 A 报道 `X -> Y` 而文献 B 报道 `X -| Y`）时，自动在面板与边上给出冲突预警，辅助文献批判性对比阅读。

### 5. Obsidian 深度原生融合
- **原生 Markdown 内嵌实时交互图**：在任意 `.md` 笔记中直接写 `![[信号通路.ppath]]` 或 ```` ```plant-pathway ```` 代码块，无需依赖 Dataview 即可原生渲染支持缩放拖拽的矢量通路图，`.ppath` 修改后自动热刷新，并附带 `🌿 打开白板编辑` 快捷跳转按钮。
- **双向链接与全局 Graph View 图谱联动**：关联或双击创建 `[[基因笔记.md]]` 时，自动在该基因笔记的 YAML Frontmatter 中同步维护 `pathways: ["[[信号通路.ppath]]"]`，让 Obsidian 全局关系图谱自然呈现「基因 ↔ 信号通路」双向网络。

### 6. 本地拟南芥基因速查与多器官统一单细胞图谱（AtGeneAtlas v1.2）
内置 **🔬 基因速查** 面板，直连本地 `AtGeneAtlas`（FastAPI + SQLite，收录 **33,425** 个拟南芥基因，单细胞图谱并集覆盖 **34,536** 个基因位点）：
- **18 器官组织转录组表达热图**（EMBL-EBI Expression Atlas `E-MTAB-7978`）；
- **南京大学 scPlantDB 统一数据库三大器官单细胞解剖热图**：
  - 🌱 **根尖单细胞图谱（`SRP285040`）**：8 类根尖细胞同心横切解剖热图；
  - 🍃 **成熟莲座叶单细胞图谱（`DRP009643`）**：15,400 细胞、6 类叶片细胞（叶肉、表皮铺路细胞、气孔保卫细胞、叶脉维管、伴胞、筛管分子）叶片横切解剖热图；
  - 🌸 **花序发育单细胞图谱（`SRP320285`）**：15,662 细胞、9 类花发育 4–5 期细胞（花分生组织、花序表皮、花萼/苞片叶肉、皮层、维管形成层、韧皮部、木质部及 S / G2/M 期细胞）花序分生组织解剖热图；
- 支持一键**批量补全画布全部基因中文功能注释与亚细胞定位**，或双击节点生成带三大器官单细胞表达表的完整 `[[基因笔记]]`。

### 7. 多格式导出
- 一键导出 **SVG 矢量图**、**3× 高清 PNG**、**Obsidian 原生 `.canvas` 白板**（含区块 `group`）以及 **Markdown 文献综述笔记**。

---

## 📦 仓库目录结构（模块化单一源码架构）

```text
plant-pathway-studio/
├── src/                      # 统一模块化核心引擎源码 (Single Source of Truth)
│   ├── core/                 # 分类体系、PTM、复合体、DSL 解析序列化与多格式导出
│   ├── layout/               # 7 种智能排版引擎（含亚细胞泳道、3 级聚焦与 Sugiyama B 样条路由）
│   ├── renderer/             # SVG 渲染核心与 60FPS rAF 增量拖拽更新器
│   ├── integrations/         # AtGeneAtlas 多器官单细胞客户端与基因笔记模板
│   ├── ui/                   # 交互式白板工作台（框选、快照、文献溯源、Ctrl+F 搜索）
│   └── targets/              # 三端适配入口（Obsidian 插件 / 独立网页 / DataviewJS）
├── build.py                  # 跨平台零依赖一键构建脚本（支持 Linux / macOS / Windows）
├── install_linux.sh          # Linux 一键编译、自动安装 Obsidian 插件、桌面图标与 systemd 服务
├── obsidian-plugin/          # 构建产物 1：Obsidian 原生交互白板与内嵌插件 (.ppath)
│   ├── manifest.json         # v2.0.0
│   ├── main.js
│   └── styles.css
├── index.html                # 构建产物 2：零依赖单文件独立网页版（双击即用）
├── obsidian/                 # 构建产物 3：Obsidian DataviewJS 脚本与示例笔记
│   ├── plant-pathway.js
│   └── 使用示例_植物文献笔记.md
├── atgene-atlas/             # AtGeneAtlas 拟南芥基因与根/叶/花单细胞图谱后端 (FastAPI)
│   ├── app.py                # API 服务（默认 http://127.0.0.1:8765）
│   ├── build_db.py           # 本地 SQLite 数据库构建脚本（UniProt + 18器官 + 根/叶/花单细胞）
│   ├── translator.py         # 英译中与 SQLite 持久化缓存
│   ├── static/               # 独立网页前端（含全株、根横切、叶横切、花序分生组织 SVG 热图）
│   ├── requirements.txt      # Python 依赖清单
│   ├── start_web.sh          # Linux / macOS 一键启动脚本（自动管理 .venv 与桌面/SSH 模式）
│   └── start_web.bat         # Windows 一键启动脚本
└── README.md
```

---

## 🚀 快速上手

### 方式一：安装 Obsidian 原生白板插件（推荐主力使用）
1. 将本仓库中的 `obsidian-plugin/` 文件夹复制到你的 Obsidian 仓库插件目录下，并重命名为 `plant-pathway-studio`：
   ```text
   <你的Obsidian仓库>/.obsidian/plugins/plant-pathway-studio/
   ├── manifest.json
   ├── main.js
   └── styles.css
   ```
2. 打开 Obsidian → **设置 → 第三方插件**，刷新并启用 **PlantPath**（若已安装旧版，按 `Ctrl + P` 执行 `Reload app without saving` / 重新加载应用即可生效）。
3. 点击左侧工具栏的 🌿 图标新建 `.ppath` 交互式通路白板，或在任意 `.md` 笔记中通过 `![[xxx.ppath]]` 原生嵌入通路图。

### 方式二：启动本地 AtGeneAtlas 基因与单细胞数据库（可选，解锁基因速查）
> 注：为保持 GitHub 仓库轻量，本地构建的 SQLite 数据库 `arabidopsis.db`（约 91 MB）与原始数据目录 `data_raw/` 已通过 `.gitignore` 排除。

```bash
cd atgene-atlas
pip install -r requirements.txt
# 将 UniProtKB / E-MTAB-7978 / scPlantDB (SRP285040 根尖、DRP009643 叶片、SRP320285 花序) 数据放入 data_raw/ 后运行：
python build_db.py
# 启动本地服务（默认监听 http://127.0.0.1:8765）
uvicorn app:app --host 127.0.0.1 --port 8765
```
- **Windows 一键启动**：直接双击 `atgene-atlas/start_web.bat`。
- **Linux / macOS 一键启动**：在终端执行 `bash atgene-atlas/start_web.sh`（首次运行若缺少依赖会自动创建 `.venv` 虚拟环境并安装；图形桌面下自动打开浏览器，SSH 无头服务器自动静默运行）。

### 方式三：🐧 Linux 专属一键部署与课题组服务器模式
全面兼容 Ubuntu / Debian / Fedora / Arch / Mint（支持 `.deb`、`AppImage`、`Flatpak` 与 `Snap` 版 Obsidian，并内置思源黑体 / Noto Sans CJK / 文泉驿微米黑字体栈保障 Linux 中文矢量渲染与导出效果）：

```bash
# 1. 编译三端产物，并自动探测本机 Linux Obsidian 仓库完成插件安装：
bash install_linux.sh

# （可选）手动指定你的 Obsidian 仓库路径，同时预装基因库虚拟环境 + 添加 GNOME/KDE 应用菜单图标：
bash install_linux.sh --vault "~/Documents/Obsidian Vault" --setup-atlas --desktop

# （可选）将 AtGeneAtlas 注册为 Linux 用户级 systemd 开机后台服务：
bash install_linux.sh --systemd

# （可选）在实验室 Linux 服务器上开放局域网共享，课题组成员在插件设置中填入 http://服务器IP:8765 即可共用单细胞库：
bash atgene-atlas/start_web.sh --host 0.0.0.0 --port 8765 --no-browser
```

### 方式四：独立网页版 / 源码二次构建
- **独立网页版**：直接打开根目录的 `index.html`（Linux 下也可运行 `xdg-open index.html`），完全离线可用；点击「🔬 基因速查」右上角 `⚙` 可随时切换本地或远程 Linux 基因库地址。
- **从源码重新构建三端产物**：修改 `src/` 下任意模块后，在仓库根目录运行：
  ```bash
  python3 build.py
  ```

---

## 🙏 致谢与开发声明 (Acknowledgments)

本项目由作者基于植物生物学文献阅读的实际科研需求提出整体设计、功能规划、生物学交互规范并主导迭代验证，并与 **Antigravity（Google DeepMind AI 编程助手）** 协作完成模块化架构设计、智能拓扑排版算法开发与文档整理。

同时衷心感谢以下公开植物生物学数据资源为 AtGeneAtlas 模块提供数据基础：
- **UniProtKB**（*Arabidopsis thaliana* 参考蛋白质组 `UP000006548`）
- **EMBL-EBI Expression Atlas**（`E-MTAB-7978`，Mergner et al., *Nature* 2020）
- **scPlantDB**（南京大学植物单细胞数据库统一收录的拟南芥根尖 `SRP285040`、成熟莲座叶 `DRP009643` 与花序发育 `SRP320285` 单细胞表达图谱，He et al., *Nucleic Acids Research* 2024）
