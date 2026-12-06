# 鱼菜共生数字化工厂：文档库导航地图 (Documentation Map)

欢迎来到**连锁数字化农业工厂（鱼菜共生系统）**的官方文档库。本库横跨水产养殖学、设施园艺学、IIoT 工业自动化、计算机视觉及具身智能等多个学科。为了降低开发与管理耦合度，文档库已完成“高内聚、低耦合、强因果对齐”的标准化重构。

请查阅下方导航图以快速定位您需要阅读的设计与规范文件（在 IDE 内支持直接点击跳转）：

---

## 🗺️ 文档目录结构树

```text
docs/
├── README.md                                          # 🗺️ 本导航地图 (文档总入口)
├── images/                                            # 统一静态图表与视觉资源
│   ├── 温室与设施构想01.png
│   └── 总体示意图.png
│
├── 01_introduction_and_glossary/                      # 📌 01. 企业宗旨、背景、认知与术语体系
│   ├── 01_企业使命愿景与核心价值观.md                 # 🌟 最高纲领：使命愿景、商业哲学与ESG社会责任
│   ├── 02_项目背景与技术团队分工.md                   # 👥 组织层：传统痛点、转型契机与各团队职责边界
│   ├── 03_多学科术语表.md                             # 📖 语言层：跨水产/农艺/IIoT/AI/财务核心术语表
│   └── 04_鱼菜共生数字工业化白皮书.md                 # 🧠 机理层：从“生物玄学”到“数字精密工业”顶层认知
│
├── 02_requirements_and_plans/                         # 📌 02. 需求、商业采购与工程设计规范体系 (EPC分层架构)
│   ├── README.md                                      # 📖 体系总纲与各专业子目录快速导引
│   ├── 01_requirements/                               # 📌 需求规划层 (用户故事 / 调研 / 分期计划)
│   ├── 02_procurement_and_boms/                       # 🛒 商业采购与财务台账 (SSOT 唯一价格源)
│   ├── 03_engineering_specs/                          # ⚙️ 详细工程与技术设计规范 (机电水暖)
│   └── 04_operations_and_sops/                        # 📋 现场施工、验收与运维 SOP
│
├── 03_system_architecture/                            # 📌 03. 宏观系统设计与基础规范
│   ├── 01_系统宏观架构设计.md                         # 连锁数字化工厂云边端协同架构
│   ├── 02_MVP物理与物联拓扑.md                        # 一期极简物联闭环与汇川 PLC 自治拓扑
│   ├── 03_接口与数据契约规范.md                       # 严格 ISO 8601 UTC 毫秒时间与 MQTT 契约
│   ├── 04_YOLO11活体生物数据集构建规范.md             # 📷 生物表型分类、D1/SQL Schema 与 YOLO11 标准
│   ├── 05_设施与物联网资产编码规范.md                 # 🏷️ L1~L6 六级设施编码字典、浮板解耦模型与 SketchUp 契约
│   ├── 06_农业数字孪生与多尺度仿真体系规范.md         # 🌐 Macro几何/Meso流体微气候/Micro活体 Bio-Twin 与 What-If 推演
│   ├── 07_AI分层自主决策与闭环控制规范.md             # 🤖 L0~L5 分级、多时间尺度控制闭环、P0~P3 仲裁与安全包络
│   ├── 08_电气系统图与拓扑数据契约规范_Electrical_Topology_Schema.md # ⚡ 机器可读低压配电系统图、TypeScript+Zod Schema与数字孪生绑定
│   ├── 09_水动力拓扑与水循环数据契约规范_Hydraulic_Topology_Schema.md # 🌊 全厂水循环拓扑、多源补水预处理、Zod流量守恒与P&ID自动渲染
│   ├── 10_全厂实物资产台账与5S定置管理数据契约规范_Asset_and_5S_Ledger_Schema.md # 📋 五层资产分治、5S影子板形迹管理、飞书Base五大分表Schema与Zod数据契约
│   ├── 11_设施物理拓扑与多作物排产数据契约规范_Facility_and_Agronomy_Schema.md # 🌾 大棚物理拓扑、多作物档案与动态排产契约
│   ├── 12_全厂飞书通知中台与交互卡片数据契约规范_Feishu_Notification_Contract.md # 🔔 飞书自建应用机器人、一应用多群路由、告警分级与电费/传感器推送契约
│   ├── 14_工程图纸与资产二维码门户架构规范.md         # 📐 工程图纸中心 (blueprints.guoshu.dev)、星型SSOT对齐、扫码权限分级与A4保命卡打印
│   ├── 15_统一飞书认证与组织架构同步规范.md           # 🔐 统一飞书 SSO (auth.guoshu.dev)、企业 tenant_key 隔离与 30 分钟组织同步
│   └── 16_基地运营AI问答与全库迁移规范.md             # 👷 基地运营问答 (ops.guoshu.dev)、全库 D1 迁移统一与临时工 T-1 补录规范
│
├── 04_subsystems/                                     # 📌 04. 九大自治子系统 (专属模块化目录体系)
    ├── 01_aquaculture/                                # 🐟 01. 水产养殖子系统
    │   └── README.md                                  # 荧光 DO 监测 (深圳国数质保3年)、24h在线氨氮反演、PLC 保命与 YOLO11 估重
    │
    ├── 02_hydroponics/                                # 🌱 02. 水培种植子系统
    │   ├── README.md                                  # VPD/PPFD 软反演、调理池脉冲加药与产量预测主设计
    │   ├── 01_调节池水力计算与加药自治规范.md         # 🧪 水力物料守恒、容积与流量计算推导及加药自治
    │   ├── 02_大空间温室立体微气候感知与温控策略规范.md # 🌡️ 8.1米大空间垂直分层测温阵列、室外超声波气象站与三级温控策略
    │   ├── 03_水培蔬菜全周期通用标准作业程序_Master_SOP.md
    │   ├── 04_水培生菜与空心菜品类专向栽培作业指导书_WI.md
    │   ├── 05_大棚设施与生态环境日常巡检与维护标准规范.md
    │   ├── 06_过渡期环境与水质飞书多维表格数据模型及人机双轨校准规范.md
    │   └── sop_kanban/                                # 📋 8 张工位现场目视化看板 (KB-00 ~ KB-07)
    │
    ├── 03_energy_optimization/                        # ⚡ 03. 能耗优化子系统
    │   ├── README.md                                  # 分回路电表感知与 TOU 电价下的 MPC 避峰套利
    │   └── 01_养殖水动力与全厂运行能耗估算模型_非正式草案.md # 📊 17座鱼池水动力/气泵功率推导、全厂分场景用电与0.65元/度电费测算
    │
    ├── 04_robotics_and_dispatch/                      # 🤖 04. 智能调度与机器人
    │   └── README.md                                  # RCS 金字塔调度、VDA 5050 与力控具身收割
    │
    ├── 05_supply_chain_and_commerce/                  # 📊 05. 供应链与商贸协同子系统
    │   └── README.md                                  # 产供销一体化、四维选品、30天ATP、APS以销定产与COGS业财对冲
    │
    ├── 06_brand_traceability_crm/                     # 💼 06. 品牌溯源、客户运营与舆情感知子系统
    │   └── README.md                                  # 一物一码区块链防伪、B2B商超门户、B2C会员360°全息与全网社媒舆情AI大盘
    │
    ├── 07_quality_assurance_lab/                      # 🔬 07. 品质控制与实验室子系统
    │   ├── README.md                                  # IQC/IPQC/OQC三道防线、仪器台账与 e-COA 防伪存证
    │   └── 01_全球主要国家与地区农业食品安全标准比对规范.md # 🌍 欧盟EU/日本肯定列表/中国GB/美国FDA/德瑞私标全景对比与工厂内控SOP
    │
│   ├── 08_agronomy_knowledge_rnd/                     # 🧑‍🔬 08. 农艺机理与学术知识支持子系统
│   │   ├── README.md                                  # Crop Ontology本体、FvCB光合模型、12座试验舱配方R&D与GraphRAG
│   │   └── 01_温室作物蒸腾量估算与感知算法规范.md     # 🍃 Stanghellini 蒸腾模型、红外叶温感知与 Jarvis 气孔模型
│   │
│   └── 09_video_streaming_service/                    # 📹 09. 视频监控与流媒体微服务子系统
│       ├── README.md                                  # MediaMTX+FFmpeg内存切片、4G按需省流、多系统嵌入网关API与权限分级
│       ├── 01_数据库表结构与边云控制协议.md           # Cloudflare D1 表结构与边云控制协议
│       └── 02_视频微服务一期实施计划.md               # 视频微服务一期工程实施计划与验收标准
│
├── 05_brand_and_marketing/                            # 💼 05. 品牌战略、感性工程与营销实战知识库
│   ├── README.md                                      # 品牌体系全景图、双轴法则与模块导读
│   ├── 01_品牌战略与认知系统工程白皮书.md              # 🌟 品牌战略纲领：双轮驱动(Intel Inside)、数据到品牌的工程编译与全链风控防线
│   ├── 02_感性体验与多模态情绪设计规范.md              # 🌸 情绪与体验工程：五感设计(呼吸包装/脆响ASMR)、自律生活方式与生命生态叙事
│   ├── 03_农水产品客户异议与品质答辩手册.md            # 🛡️ 营销防御武器库：13 大尖锐客户与买手异议物理/机理答辩实战
│   ├── 04_跨界品牌工程与消费心智启示录.md              # 💡 跨界启示录：美妆面膜/戴森美学/依云神圣化/Lululemon身体觉知与实操工具箱
│   └── 05_全球标杆农产品品牌工程与溢价启示录.md        # 🏆 同界标杆篇：新西兰佳沛/近大金枪鱼/夕张甜瓜/5J火腿四大神话与落地工具箱
│
├── adr/                                               # 🧭 架构决策记录 (Architecture Decision Records)
├── references/                                        # 📚 外部参考译著 (如 FAO 589 中文全本)
└── 99_archive/                                        # 📜 历史归档与已取代底稿 (只读留档，非现行 SSOT)
```

---

## 🚀 核心文档快速跳转通道

### 1. 基础入门与认知 (Beginners Start Here)
* 研读 [01_企业使命愿景与核心价值观.md](./01_introduction_and_glossary/01_企业使命愿景与核心价值观.md) 了解最高行动宪章、三步走战略与四大核心价值观。
* 阅读 [02_项目背景与技术团队分工.md](./01_introduction_and_glossary/02_项目背景与技术团队分工.md) 了解项目发起契机、传统痛点与团队技术分工。
* 打开 [03_多学科术语表.md](./01_introduction_and_glossary/03_多学科术语表.md) 快速对齐跨学科名词（TAN、DO、FCR、VPD、PPFD、DLI、MPC、Cloudflare D1/R2、ISO 8601 等）。
* 精读 [04_鱼菜共生数字工业化白皮书.md](./01_introduction_and_glossary/04_鱼菜共生数字工业化白皮书.md) 树立系统的工程机理与 AI 决策心智模型。

### 2. 需求分析与实施规划 (Requirements & Plans)
* 查阅 [01_用户故事与需求矩阵.md](./02_requirements_and_plans/01_requirements/01_用户故事与需求矩阵.md) 了解养殖长、种植长、工程电工、销售经理、采购主管、终端消费者及集团高管的核心诉求与 KPI。
* 参考 [02_全体系调研提纲.md](./02_requirements_and_plans/01_requirements/02_全体系调研提纲.md) 执行基地一线硬件资产与数据断层的实地踏勘。
* 研读 [03_第一期工程实施里程碑与分期路线图.md](./02_requirements_and_plans/01_requirements/03_第一期工程实施里程碑与分期路线图.md) 了解现行三期演进边界与一期 M1~M4 交付里程碑（具体采购金额以总台账 SSOT 为准）。
* 查阅 [00_第一期总工程预算与采购总台账.md](./02_requirements_and_plans/02_procurement_and_boms/00_第一期总工程预算与采购总台账.md) 获取精准 SKU 订货号、各原子 BOM（含 [BOM_13_正门PoE电磁门禁与人脸联动硬件采购清单.md](./02_requirements_and_plans/02_procurement_and_boms/boms/BOM_13_正门PoE电磁门禁与人脸联动硬件采购清单.md)）及通电验收 Checklist。
* 查阅 [01_现场弱电线缆选型与布线施工规范.md](./02_requirements_and_plans/03_engineering_specs/01_现场弱电线缆选型与布线施工规范.md) 掌握弱电智能化架构、固定IP字典、485站号字典、UPS断电保命与线缆快拆施工工艺标准。
* 查阅 [02_全厂强电动力配电与电气工程规划规范.md](./02_requirements_and_plans/03_engineering_specs/02_全厂强电动力配电与电气工程规划规范.md) 掌握 380V/220V 负荷计算、分级动力箱回路、电缆截面载流量、ATS 应急自投及防雷接地规范。
* 查阅 [03_深圳光明基地双棚跨区大闭环水循环系统工程设计规范.md](./02_requirements_and_plans/03_engineering_specs/03_深圳光明基地双棚跨区大闭环水循环系统工程设计规范.md) 掌握跨区连通双棚的大闭环水力循环管道标高与压力平衡计算。
* 查阅 [04_中央PLC智能主控制柜配盘与电气工程规范.md](./02_requirements_and_plans/03_engineering_specs/04_中央PLC智能主控制柜配盘与电气工程规范.md) 掌握化验室中央主控制柜钣金、双风道散热、纯铜灰蓝端子、熔断保护及 FAT 验收规范。
* 查阅 [05_水质调理区边缘控制箱与原位水质感知工程规范.md](./02_requirements_and_plans/03_engineering_specs/05_水质调理区边缘控制箱与原位水质感知工程规范.md) 掌握调理池边缘控制箱、原位浮动浸入式水质感知电极（3秒提拉）与强电近距防干扰红线。
* 查阅 [06_温室立柱微气候边缘控制箱与立体气象感知工程规范.md](./02_requirements_and_plans/03_engineering_specs/06_温室立柱微气候边缘控制箱与立体气象感知工程规范.md) 掌握大棚 8 米立柱微气候感知箱、3层温湿度逆温层解析、冠层红外 CO2 监测与环流风机动力解耦规范。
* 查阅 [07_温室大棚移动视觉巡检与蔬菜生长溯源系统设计方案_无人机与悬挂轨道.md](./02_requirements_and_plans/03_engineering_specs/07_温室大棚移动视觉巡检与蔬菜生长溯源系统设计方案_无人机与悬挂轨道.md) 掌握水培长跑道垂直自上向下正射成像技术、室内非GPS定位导航、防下洗气流伤苗掀板试验、无人机回巢充电与棚顶悬挂轨道滑车双路线对比及 ExG 生长溯源流水线。
* 查阅 [08_中央PLC智能主控制柜盘内接线表与导线选型施工手册.md](./02_requirements_and_plans/03_engineering_specs/08_中央PLC智能主控制柜盘内接线表与导线选型施工手册.md) 掌握中央控制柜内部 BVR 导线规格分色、VE/TE 管状冷压端头压接、From-To 点对点接线字典与一期纯感知模式下的无源悬空实操规范。
* 查阅 [09_全厂视频监控PoE网络布线与交换机端口线号施工规范.md](./02_requirements_and_plans/03_engineering_specs/09_全厂视频监控PoE网络布线与交换机端口线号施工规范.md) 掌握主柜 24 口全千兆 PoE+ 交换机（`GPS424 V3`）物理端口固化映射、三段式线号体系 (`NET-CAM01-P24`)、两端对称覆膜防水打标、Cat5e STP 制作与大棚高空防倒灌 U 型滴水弯工艺 (SSOT)。
* 查阅 [10_正门PoE电磁门禁控制接线与云边联动技术规范.md](./02_requirements_and_plans/03_engineering_specs/10_正门PoE电磁门禁控制接线与云边联动技术规范.md) 掌握正门 25m PoE (`Port 18`) 供电分离、NC 物理出门按钮兜底与人脸联动架构。
* 查阅 [11_边缘控制箱盘内接线表与传感器傻瓜化接线施工手册.md](./02_requirements_and_plans/03_engineering_specs/11_边缘控制箱盘内接线表与传感器傻瓜化接线施工手册.md) 掌握 3 台边缘控制箱（`AP-EDGE-01/02/03`）BVR 线色线径、底板 10 孔分工、`PS2403BG`+`ZLAN6808-3`（`485-4G` 口）点对点接线表与单端屏蔽防地环路工艺。
* **【全厂 SOP 总入口】** 查阅 [04_operations_and_sops/README.md](./02_requirements_and_plans/04_operations_and_sops/README.md) 统览一线实操、边缘运维与各车间工位标准。
* **【一线实操红宝书】** 查阅 [01_初级农艺师现场作业技能清单与实操SOP.md](./02_requirements_and_plans/04_operations_and_sops/01_初级农艺师现场作业技能清单与实操SOP.md) 掌握面向初中文化一线员工的大白话实操规范（打扫卫生/影子板防丢/海绵育苗定植/慢撒喂鱼看浮头及20项通关考核打勾清单）。
* **【边缘工控机远程运维】** 查阅 [02_倍控N100工控机远程SSH与Cloudflare隧道运维SOP.md](./02_requirements_and_plans/04_operations_and_sops/02_倍控N100工控机远程SSH与Cloudflare隧道运维SOP.md) 掌握 `ssh n100` / `ssh n100-lan` 双通道接入、隧道保活与排障避坑备注。

### 3. 宏观架构与数据底座 (Global Architecture & Data Base)
* 查阅 [01_系统宏观架构设计.md](./03_system_architecture/01_系统宏观架构设计.md) 建立多基地连锁的云边端协同大局观。
* 参考 [02_MVP物理与物联拓扑.md](./03_system_architecture/02_MVP物理与物联拓扑.md) 掌握底层汇川 PLC、边缘网关与 Cloudflare Serverless 连通逻辑。
* **【核心数据红线】** [03_接口与数据契约规范.md](./03_system_architecture/03_接口与数据契约规范.md) 规定了所有 API 必须采用的 **严格 ISO 8601 UTC 毫秒时间格式 (`YYYY-MM-DDTHH:mm:ss.000Z`)** 与数据湖冷热分层架构。
* 查阅 [04_YOLO11活体生物数据集构建规范.md](./03_system_architecture/04_YOLO11活体生物数据集构建规范.md) 掌握生物表型、SQL Schema 与点云标注规范。
* **【空间与资产底座】** 查阅 [05_设施与物联网资产编码规范.md](./03_system_architecture/05_设施与物联网资产编码规范.md) 掌握 L1~L6 六级设施编码字典、浮板跨池解耦模型与 SketchUp / Three.js 命名契约。
* **【数字孪生中台】** 查阅 [06_农业数字孪生与多尺度仿真体系规范.md](./03_system_architecture/06_农业数字孪生与多尺度仿真体系规范.md) 掌握 Macro 空间几何、Meso 流体微气候场与 Micro 动植物活体 Bio-Twin 仿真模型与 What-If 推演引擎。
* **【AI 自主决策中枢】** 查阅 [07_AI分层自主决策与闭环控制规范.md](./03_system_architecture/07_AI分层自主决策与闭环控制规范.md) 掌握 L0~L5 农业自主决策分级标准、0.1s PLC 硬件保命至月度云端排产多时间尺度控制及安全包络仲裁机制。
* **【电气即代码 (EaC)】** 查阅 [08_电气系统图与拓扑数据契约规范_Electrical_Topology_Schema.md](./03_system_architecture/08_电气系统图与拓扑数据契约规范_Electrical_Topology_Schema.md) 掌握低压配电系统图的 TypeScript + Zod Schema 规则引擎、一期标准 JSON 拓扑与数字孪生动态着色机制。
* **【水动力即代码 (HWaC)】** 查阅 [09_水动力拓扑与水循环数据契约规范_Hydraulic_Topology_Schema.md](./03_system_architecture/09_水动力拓扑与水循环数据契约规范_Hydraulic_Topology_Schema.md) 掌握多源补水脱毒预处理、17池RAS水循环模型、Zod流量守恒断言、车间独立实例库与 P&ID 自动渲染机制。
* **【实物资产与 5S 定置中台】** 查阅 [10_全厂实物资产台账与5S定置管理数据契约规范_Asset_and_5S_Ledger_Schema.md](./03_system_architecture/10_全厂实物资产台账与5S定置管理数据契约规范_Asset_and_5S_Ledger_Schema.md) 掌握五层实物资产分治、5S影子板形迹管理、三色生物安全防线、飞书多维表格五大分表 Schema 字典与自动化预警工作流。
* **【设施拓扑与多作物排产】** 查阅 [11_设施物理拓扑与多作物排产数据契约规范_Facility_and_Agronomy_Schema.md](./03_system_architecture/11_设施物理拓扑与多作物排产数据契约规范_Facility_and_Agronomy_Schema.md) 掌握大棚物理拓扑、多作物主数据与动态排产调度契约。
* **【飞书通知中台契约】** 查阅 [12_全厂飞书通知中台与交互卡片数据契约规范_Feishu_Notification_Contract.md](./03_system_architecture/12_全厂飞书通知中台与交互卡片数据契约规范_Feishu_Notification_Contract.md) 掌握全厂飞书交互卡片、告警分级与通知路由契约。

### 4. 九大自治子系统详细设计 (Subsystems Detailed Design)
* **🐟 01. 水产养殖子系统**：[04_subsystems/01_aquaculture/README.md](./04_subsystems/01_aquaculture/README.md)（荧光 DO 监测、PLC 0.1s 硬件保命、AI 抢食投喂）
* **🌱 02. 水培种植子系统**：[04_subsystems/02_hydroponics/README.md](./04_subsystems/02_hydroponics/README.md)（VPD/PPFD 软反演、调理池脉冲加药、立体微气候温控）
  - 细节规范：[01_调节池水力计算与加药自治规范.md](./04_subsystems/02_hydroponics/01_调节池水力计算与加药自治规范.md)
  - 细节规范：[02_大空间温室立体微气候感知与温控策略规范.md](./04_subsystems/02_hydroponics/02_大空间温室立体微气候感知与温控策略规范.md)
  - 现场标准与看板：[03_水培蔬菜全周期通用标准作业程序_Master_SOP.md](./04_subsystems/02_hydroponics/03_水培蔬菜全周期通用标准作业程序_Master_SOP.md) · [04_水培生菜与空心菜品类专向栽培作业指导书_WI.md](./04_subsystems/02_hydroponics/04_水培生菜与空心菜品类专向栽培作业指导书_WI.md) · [05_大棚设施与生态环境日常巡检与维护标准规范.md](./04_subsystems/02_hydroponics/05_大棚设施与生态环境日常巡检与维护标准规范.md) · [06_过渡期环境与水质飞书多维表格数据模型及人机双轨校准规范.md](./04_subsystems/02_hydroponics/06_过渡期环境与水质飞书多维表格数据模型及人机双轨校准规范.md) · [sop_kanban/](./04_subsystems/02_hydroponics/sop_kanban)
* **⚡ 03. 能耗优化子系统**：[04_subsystems/03_energy_optimization/README.md](./04_subsystems/03_energy_optimization/README.md)（分回路能耗计量、TOU 下的 MPC 热泵套利）
  - 细节规范：[01_养殖水动力与全厂运行能耗估算模型_非正式草案.md](./04_subsystems/03_energy_optimization/01_养殖水动力与全厂运行能耗估算模型_非正式草案.md)
* **🤖 04. 智能调度与机器人**：[04_subsystems/04_robotics_and_dispatch/README.md](./04_subsystems/04_robotics_and_dispatch/README.md)（RCS 金字塔调度、VDA 5050 与力控具身收割）
* **📊 05. 供应链与商贸协同**：[04_subsystems/05_supply_chain_and_commerce/README.md](./04_subsystems/05_supply_chain_and_commerce/README.md)（产供销一体化、四维选品、30天ATP、APS以销定产、COGS业财对冲）
* **💼 06. 品牌溯源、客户运营与舆情感知**：[04_subsystems/06_brand_traceability_crm/README.md](./04_subsystems/06_brand_traceability_crm/README.md)（一物一码区块链溯源、B2B商超门户、B2C会员360°全息与全网社媒舆情AI大盘）
* **🔬 07. 品质控制与实验室**：[04_subsystems/07_quality_assurance_lab/README.md](./04_subsystems/07_quality_assurance_lab/README.md)（IQC/IPQC/OQC三道防线、普析仪器台账、4°C留样室与e-COA防伪存证）
  - 细节规范：[01_全球主要国家与地区农业食品安全标准比对规范.md](./04_subsystems/07_quality_assurance_lab/01_全球主要国家与地区农业食品安全标准比对规范.md) · [2026-09_早期驻厂检验室投资测算底稿.md](./99_archive/2026-09_早期驻厂检验室投资测算底稿.md)
* **🧑‍🔬 08. 农艺机理与学术支持**：[04_subsystems/08_agronomy_knowledge_rnd/README.md](./04_subsystems/08_agronomy_knowledge_rnd/README.md)（Crop Ontology本体、FvCB光合与Stanghellini模型、12座试验舱配方R&D与GraphRAG）
  - 细节规范：[01_温室作物蒸腾量估算与感知算法规范.md](./04_subsystems/08_agronomy_knowledge_rnd/01_温室作物蒸腾量估算与感知算法规范.md)
* **📹 09. 视频监控与流媒体微服务**：[04_subsystems/09_video_streaming_service/README.md](./04_subsystems/09_video_streaming_service/README.md)（边缘 MediaMTX/FFmpeg 内存切片、4G 按需省流模式、多系统统一嵌入 API 与权限分级）
  - 协议与计划：[01_数据库表结构与边云控制协议.md](./04_subsystems/09_video_streaming_service/01_数据库表结构与边云控制协议.md) · [02_视频微服务一期实施计划.md](./04_subsystems/09_video_streaming_service/02_视频微服务一期实施计划.md)

### 5. 品牌战略与感性营销工程 (Brand Strategy & Emotional Engineering)
* 研读 [05_brand_and_marketing/README.md](./05_brand_and_marketing/README.md) 掌握品牌认知双轴定位法则（理性确定性底座 $\times$ 感性情绪共鸣力）与知识库全景。
* 精读 [01_品牌战略与认知系统工程白皮书.md](./05_brand_and_marketing/01_品牌战略与认知系统工程白皮书.md) 掌握母品牌与认证子品牌的 Intel Inside 协同模型、技术参数编译矩阵及食品安全秒级熔断机制。
* 研读 [02_感性体验与多模态情绪设计规范.md](./05_brand_and_marketing/02_感性体验与多模态情绪设计规范.md) 掌握去科技冰冷感原则、五感多模态体验设计（防雾微孔包装/手掰咔嚓 ASMR）、四大客群情绪叙事与生命日记扫码体验。
* 查阅 [03_农水产品客户异议与品质答辩手册.md](./05_brand_and_marketing/03_农水产品客户异议与品质答辩手册.md) 作为面向精品商超买手、米其林主厨与挑剔中产消费者的 13 大尖锐异议物理/机理实战答辩武器库。
* 精读 [04_跨界品牌工程与消费心智启示录.md](./05_brand_and_marketing/04_跨界品牌工程与消费心智启示录.md) 掌握美妆面膜（即刻反馈/独处仪式/健康赎罪券）、戴森工业美学、依云水源神圣化与Lululemon身体觉知的跨界心智炼金术与五大落地实操工具箱。
* 精读 [05_全球标杆农产品品牌工程与溢价启示录.md](./05_brand_and_marketing/05_全球标杆农产品品牌工程与溢价启示录.md) 掌握新西兰佳沛干物质门禁与品种垄断、日本近大金枪鱼科学反杀野生迷信、夕张甜瓜价格锚点公关、西班牙5J火腿代谢叙事与四大同界落地战术工具箱。

---

## 🛠️ 数据规范与安全红线（【全局防护墙】）

> [!IMPORTANT]
> 凡是向系统贡献代码或进行二次设计的开发者，必须遵循以下核心约束：
> 1. **时钟必须对齐**：所有现场的 PLC、边缘网关与传感器时钟，必须通过 NTP 每小时强制同步，时差超过 $100\,\text{ms}$ 将触发系统熔断并拒收数据（详见 [03_接口与数据契约规范.md](./03_system_architecture/03_接口与数据契约规范.md)）。
> 2. **网关宽表聚合**：全厂监测点位必须由倍控 `N100` 边缘网关按 5 秒 JSON 宽表打包上报，严禁单点高频写库，将 Cloudflare D1 数据库开支死锁在 0 元/月（详见 [03_第一期工程实施里程碑与分期路线图.md](./02_requirements_and_plans/01_requirements/03_第一期工程实施里程碑与分期路线图.md)）。
> 3. **人身与生物安全**：现场部署的 AMR 无人车必须配置超声波防撞与物理碰条；PLC 梯形图的“应急曝气与投喂熔断”硬件逻辑高于一切上层软件与云端 AI 指令（详见 [01_aquaculture/README.md](./04_subsystems/01_aquaculture/README.md) 与 [04_robotics_and_dispatch/README.md](./04_subsystems/04_robotics_and_dispatch/README.md)）。

> 4. **文档高频演进与关联同步纪律 (Living Docs & SSOT)**：本库随现场工程与代码迭代持续高频更新，任何改动必须同步闭环：
>    - 修改采购单价/数量 $\rightarrow$ 同步更新 [00_第一期总工程预算与采购总台账.md](./02_requirements_and_plans/02_procurement_and_boms/00_第一期总工程预算与采购总台账.md)（禁止在工程规范或索引中硬编码金额）；
>    - 修改接口、表结构、硬件点位或运维参数 $\rightarrow$ 同步更新对应子系统规范、`README.md` 索引及文档头部 `ISO 8601 UTC` 时间戳；
>    - 重大方案/架构变更 $\rightarrow$ 旧稿迁入 `docs/99_archive/`，并在 `docs/adr/` 补写决策记录；
>    - **每次提交前必须执行 `pnpm docs:check`**，确保全库 0 断链、0 孤儿文档、BOM 算术一致。
