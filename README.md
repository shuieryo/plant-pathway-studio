# 🌿 PlantPath — 植物生物学文献调控通路与拟南芥基因工作台

专为植物生物学文献阅读、信号调控网络梳理与基因功能速查设计的一体化科研工具套件，包含 **Obsidian 原生交互式白板插件（`.ppath`）**、**零依赖独立网页版**、**Obsidian DataviewJS 嵌入脚本** 以及本地 **AtGeneAtlas 拟南芥基因与表达图谱后端**。

---

## ✨ 核心特性

### 1. 植物生物学专属调控关系语法
支持链式输入、中文全角标点与自动识别基因 / 转录因子 / 激素 / 环境信号 / 表型类别：

| 语法 | 视觉样式 | 生物学含义 |
|---|---|---|
| `A -> B` / `A -.> B` | 实线 / 虚线 + 箭头 | 直接 / 间接促进 |
| `A -\| B` / `A -.\| B` | 实线 / 虚线 + 横杠头 (T-bar) | 直接 / 间接抑制 |
| `A <-> B` / `A \|-\| B` | 双箭头 / 双横杠 | 双向促进 / 相互拮抗 |
| `A \|-> B` / `A <-\| B` | 横杠 + 箭头 | 双向负反馈（如 `WUS \|-> CLV3`） |
| `A -?- B` / `A ->? B` | 中间带 `?` | 未知关系 / 疑似待验证 |

### 2. 智能拓扑感知与 3 级中心聚焦排版
- **6 种智能排版引擎**：垂直层级通路 (`TB`)、横向通路流 (`LR`)、核心枢纽放射 (`Radial`)、环形反馈 (`Circular`)、力导向网状 (`Force`) 与 **中心聚焦排版 (`Focus-Centric`)**。
- **3 级聚焦重点（`★ 1级` / `★★ 2级` / `★★★ 主核`）**：
  - 单聚焦因子自动锚定于画布正中心 `(0, 0)`，上游居上、下游辐射展开；
  - 多聚焦因子自动形成各自的局部子中心（就近聚类卫星节点）；
  - 聚焦等级越高越居整体中心（`★★★ 主核` 居正中 → `★★ 2级` 居内环 → `★ 1级` 居外环），且支持快捷键 `H` 快速循环升级与 `🔦 聚焦` 聚光灯高亮。

### 3. 多区块模块化网络与跨区块桥接
- **独立网络区块（`@区块`）**：在同一张画布上将不同通路（如光周期、春化、激素串扰）拆分为可命名、可备注、可折叠成卡片的独立区块。
- **区块间宏观关系（`@区块关系`）**：支持直接可视化区块与区块之间的整体促进/抑制/未知关系，并采用双层复合排版。
- **默认分块独立 + 手动跨块桥接**：默认同名因子在不同区块（及自由画布）中各自独立，避免高频因子把网络扯乱；需要展示信号串扰时，可一键将多个同名因子合并为跨区块共享桥接节点，也支持随时拆回独立节点。
- **🧩 因子粘合 / 蛋白复合体（`@复合体`）**：可将 2 个或多个互作因子（如 `FLC + SVP`、`COP1 + SPA1`、`MYB + bHLH + WD40`）紧贴粘合为带统一包络壳的复合体，支持横向并排 / 纵向叠放、拖拽与自动排版整体联动，以及随时增减亚基或一键解散。

### 4. 本地拟南芥基因速查与表达图谱（AtGeneAtlas 联动）
- 内置 **🔬 基因速查** 面板，直连本地 `AtGeneAtlas`（FastAPI + SQLite）：
  - 支持按基因名（如 `FT`、`WUS`、`ARF5`）、AGI 编号（`AT1G65480`）或中英文关键词检索；
  - 展示 **18 器官组织 TPM 表达热图**（E-MTAB-7978）与 **根尖单细胞表达谱**（SRP285040）；
  - 一键**批量补全画布全部基因注释**，或双击节点自动生成带完整基因档案的 `[[基因笔记]]`。

### 5. 多格式导出
- 一键导出 **SVG 矢量图**、**3× 高清 PNG**、**Obsidian 原生 `.canvas` 白板**（含区块 `group`）以及 **Markdown 文献笔记**。

---

## 📦 仓库目录结构

```text
plant-pathway-studio/
├── obsidian-plugin/          # Obsidian 原生交互白板插件 (.ppath)
│   ├── manifest.json
│   ├── main.js
│   └── styles.css
├── atgene-atlas/             # AtGeneAtlas 拟南芥基因速查后端源码 (FastAPI)
│   ├── app.py                # API 服务（默认 http://127.0.0.1:8765）
│   ├── build_db.py           # 本地 SQLite 数据库构建脚本
│   ├── translator.py         # 英译中与本地持久化缓存
│   ├── static/               # 独立网页前端
│   ├── requirements.txt      # Python 依赖清单
│   └── start_web.bat         # Windows 一键启动脚本
├── obsidian/                 # Obsidian DataviewJS 纯文本渲染脚本与示例笔记
│   ├── plant-pathway.js
│   └── 使用示例_植物文献笔记.md
├── index.html                # 零依赖单文件独立网页版（双击即用）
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
2. 打开 Obsidian → **设置 → 第三方插件**，刷新列表并启用 **PlantPath**。
3. 点击左侧工具栏的 🌿 图标（或按 `Ctrl + P` 搜索 `PlantPath`），即可新建 `.ppath` 交互式调控通路白板。

### 方式二：启动本地 AtGeneAtlas 基因数据库（可选，解锁基因速查）
> 注：为保持 GitHub 仓库轻量，本地构建的 SQLite 数据库 `arabidopsis.db`（约 73 MB）与原始数据目录 `data_raw/` 已通过 `.gitignore` 排除。

```bash
cd atgene-atlas
pip install -r requirements.txt
# 将 UniProtKB / E-MTAB-7978 / SRP285040 原始数据放入 atgene-atlas/data_raw/ 后运行：
python build_db.py
# 启动本地服务（默认监听 http://127.0.0.1:8765）
uvicorn app:app --host 127.0.0.1 --port 8765
```
Windows 用户也可以直接双击 `atgene-atlas/start_web.bat` 启动，随后在 Obsidian 的 PlantPath 插件「🔬 基因速查」中直接调用。

### 方式三：独立网页版 / DataviewJS 脚本
- **独立网页版**：直接双击打开根目录的 `index.html`，完全离线运行。
- **DataviewJS 笔记内嵌**：安装 Obsidian 的 **Dataview** 插件并开启 *Enable JavaScript Queries*，将 `obsidian/plant-pathway.js` 放入仓库 `Scripts/` 目录，参考 `obsidian/使用示例_植物文献笔记.md` 即可在 Markdown 笔记内直接渲染。

---

## 🙏 致谢与开发声明 (Acknowledgments)

本项目由作者基于植物生物学文献阅读的实际科研需求提出整体设计、功能规划、生物学交互规范并主导迭代验证，并与 **Antigravity（Google DeepMind AI 编程助手）** 协作完成代码实现、智能拓扑排版算法开发与文档整理。

同时衷心感谢以下公开植物生物学数据资源为 AtGeneAtlas 模块提供数据基础：
- **UniProtKB**（*Arabidopsis thaliana* 参考蛋白质组 `UP000006548`）
- **EMBL-EBI Expression Atlas**（`E-MTAB-7978`，Mergner et al., *Nature* 2020）
- **scPlantDB**（南京大学拟南芥根尖单细胞表达图谱 `SRP285040`）

