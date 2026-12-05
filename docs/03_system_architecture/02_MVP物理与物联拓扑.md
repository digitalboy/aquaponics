# 连锁数字化农业工厂：02_MVP物理与物联拓扑 (MVP Physical & IoT Topology)

> **文档状态**：Active | **最后校准时间**：2026-12-05T04:00:00.000Z (ISO 8601 UTC)

本文档是**深圳光明基地（`GM01`）第一期 MVP（最小可行性产品）真实落地的物理与物联拓扑基准**，清晰刻画数据与控制流如何从**现场传感器/摄像机/门禁**，经**分布式 PoE+ 边缘箱（`ZLAN6808-3`）**与**中央弱电控制中枢（`AP-CTRL`）**，最终进入**倍控 N100 工控机与 Cloudflare Serverless 云边中台**。

> **一期工程边界（Pure Data Sensing & Video Ingestion Only）**：  
> 第一期仅落地**纯感知采集、视频监控留存与远程安全门禁**，**严禁直控大功率水泵/风机/加药泵**；二期动力反控（水泵、电磁阀、立柱环流风机、旧电表柜智能电表）与三期多柱扩展/PAR/室外微气象站/无人机巡检按规划平滑接入，不破坏现有拓扑。

```mermaid
flowchart TD
    %% 1. 现场物理感知与安防层 (Phase 1 实采落地)
    subgraph Layer1["1. 现场物理感知、视频与门禁层 (Phase 1 实采)"]
        direction LR
        PoolSensors["💧 调理池原位浮动水质探头 (×2池)<br>塞恩 RS485: pH / 宽量程EC / 氨氮三合一 / 荧光法DO(首批1支)"]
        ColSensors["⛅ 8米立柱立体气象探头 (3高度)<br>1.0m CO2+温湿+光照四合一 / 4.0m & 7.5m 高精度温湿度"]
        Cams["📹 10路海康 DS-2CD1245-LA 400万 PoE 枪机<br>(Cat5e STP · H.265主码流 + 720p/5fps子码流)"]
        Door["🚪 正门 PoE 电磁门禁 (DOOR-GATE-01)<br>(280KG五线锁 + 12V PoE分离器 + NC出门按钮)"]
    end

    %% 2. 边缘控制箱与中央网络控制中枢 (AP-EDGE + AP-CTRL)
    subgraph Layer2["2. 分布式边缘箱与中央控制中枢 (AP-EDGE + AP-CTRL)"]
        direction TB
        EdgeBoxes["📦 3座分布式 PoE+ 边缘控制箱 (AP-EDGE-01 / 02 / 03)<br>企鸥 PS2403BG (PoE+转24V隔离) + 卓岚 ZLAN6808-3 (485-4G转Modbus-TCP)<br>IP: 192.168.1.11 / .12 / .15 :502 (内置8DI/8DO预留二期反控)"]
        Switch["🌐 深桑科 GPS424 V3 (24GE PoE+2GE+2SFP · 拨码置D)<br>P01:PLC | P02:N100 | P03:光猫 | P04:AP | P18:门禁 | P19,21,22:边缘箱 | G1:NVR"]
        PLC["🔌 汇川 Easy320-0808TN + GL20-0808ETN PLC<br>(192.168.1.10 · 本地逻辑与二期硬互锁预留)"]
        NVR["📹 利旧海康 DS-7816N-Q2 16路 NVR<br>(192.168.0.201 · 2×4TB 酷鹰盘 · 20~30天本地循环录像)"]
        
        EdgeBoxes <-->|"Cat6 STP (PoE+ 802.3at + Modbus-TCP)"| Switch
        Switch <-->|"Modbus-TCP"| PLC
        Switch <-->|"RTSP 主码流 (Uplink G1)"| NVR
    end

    %% 3. 边缘工控机与云端数据中台
    subgraph Layer3["3. 倍控 N100 边缘网关与 Cloudflare Serverless 中台"]
        direction TB
        IPC["💻 倍控 N100 工业主机 (192.168.1.50 / 辅 .0.50/22)<br>• Modbus-TCP 轮询 ZLAN6808-3 & PLC (5s 宽表聚合 + 断网缓存)<br>• FFmpeg -c:v copy (tmpfs 零写盘切 5fps HLS 传 R2)<br>• Cloudflare Tunnel (ssh.guoshu.dev 远程运维)"]
        CloudAPI["⚡ Cloudflare Workers (video-gateway / api)<br>(ISO 8601 UTC 校验 · 飞书通知卡片 · 门禁指令下发)"]
        DB["🗄️ Cloudflare D1 (时序宽表 / 视频事件与设备台账)<br>📦 Cloudflare R2 (HLS 视频切片 & 告警快照)"]
        
        IPC -->|"HTTPS 加密上行 (5s 宽表 + 30s HLS + 快照)"| CloudAPI
        CloudAPI --> DB
    end

    PoolSensors -->|"RS485 (ZC-RVVSP 4×0.5)"| EdgeBoxes
    ColSensors -->|"RS485 (ZC-RVVSP 4×0.5)"| EdgeBoxes
    Cams -->|"Cat5e STP (PoE+ RTSP)"| Switch
    Door -->|"Cat5e STP (Port 18 · .1.18)"| Switch
    Switch <-->|"Port 02 (enp2s0)"| IPC

    %% 样式美化
    style Layer1 fill:#e1f5fe,stroke:#01579b,stroke-width:2px
    style Layer2 fill:#fff3e0,stroke:#e65100,stroke-width:2px
    style Layer3 fill:#e8f5e9,stroke:#1b5e20,stroke-width:2px
    style EdgeBoxes fill:#ffe0b2,stroke:#e65100,stroke-width:1px
    style IPC fill:#a5d6a7,stroke:#1b5e20,stroke-width:1px
```

---

## 💡 一期 MVP 拓扑核心工程原理

### 原理一：分布式 PoE+ 隔离转 24V 与串口透传（Layer 1 $\rightarrow$ Layer 2）
* **边缘免强电与零压降**：进水调理池（`AP-EDGE-01`, 40m）、出水调理池（`AP-EDGE-02`, 20m）与 8 米立柱（`AP-EDGE-03`, 30m）一期均不拉 220V 强电，统一由主柜 `GPS424 V3` 交换机（`Port 21 / 22 / 19`）输出 `IEEE 802.3at (PoE+)`，经箱内 **企鸥 `PS2403BG`** 隔离输出 `24VDC`，直供 **卓岚 `ZLAN6808-3`** 与塞恩 RS-485 探头（单箱实耗 `<10W`，共享主柜 UPS）。
* **协议透传与二期控制解耦**：塞恩传感器全部接入 `ZLAN6808-3` 的 **`485-4G`** 串口（`9600-8-N-1`，`Modbus TCP<->RTU`）；同时 `ZLAN6808-3` 内置 `8DI / 8DO`（`5A@250VAC` 继电器）在一期保持无源悬空，二期只需在外部动力箱引接强电即可就近闭环控制水泵、电磁阀与环流风机。

### 原理二：双网段协同采集与低写盘视频切片（Layer 2 $\rightarrow$ Layer 3）
* **倍控 `N100` 核心职责**（`192.168.1.50` 叠加 `192.168.0.50/22`）：
  1. **工控数据采集**：通过 `Modbus-TCP` 并发轮询 3 台 `ZLAN6808-3`（`.11/.12/.15:502`）及汇川 `Easy320` PLC（`.10:502`），汇总为 5s 宽表；
  2. **零伤盘视频推流**：10 路海康枪机主码流（H.265）直写利旧海康 `DS-7816N-Q2` NVR（`192.168.0.201`，2×4TB 酷鹰盘本地存 20~30 天）；`N100` 仅拉取 `720p / 5 fps / H.264` 子码流，在内存盘 `tmpfs` 中零转码（`FFmpeg -c:v copy`）切片上传 Cloudflare R2，实现 **0 写入 128G 系统盘**；
  3. **远程安全运维与门禁联动**：通过 Cloudflare Tunnel（`ssh.guoshu.dev`）提供免公网 IP 远程 SSH，并负责执行云端下发的正门 PoE 电磁门禁（`192.168.1.18`）点动开门与 `DI1` 门磁超时告警。

### 原理三：云边协同数据契约与分期演进（Layer 3 $\rightarrow$ Phase 2/3）
* **严格时间戳与资产编码**：所有上云 JSON 载荷与告警事件强制使用 **严格 ISO 8601 UTC 毫秒时间**（如 `2026-12-05T04:00:00.000Z`），并携带标准资产编码（详见 [03_接口与数据契约规范.md](./03_接口与数据契约规范.md) & [05_设施与物联网资产编码规范.md](./05_设施与物联网资产编码规范.md)）。
* **Phase 2 / Phase 3 平滑演进**：
  * **二期**：旧电表柜接入威胜三相智能电表（经主柜中盛 8 口隔离 485 Hub）、鱼池荧光法 DO 与吹扫气泵、激活 `AP-EDGE-01~03` 与主柜继电器反控闭环、门禁升级双目活体人脸一体机；
  * **三期**：其余 5 柱立体微气候、PAR 光量子计、室外六要素微气象站、大棚视觉巡检机器人/无人机联动。

---

## 🔗 相关专项技术规范索引 (Single Source of Truth)

* **宏观系统架构设计**：👉 [01_系统宏观架构设计.md](./01_系统宏观架构设计.md)
* **接口与数据契约规范 (严格 ISO 8601 UTC)**：👉 [03_接口与数据契约规范.md](./03_接口与数据契约规范.md)
* **设施与物联网资产编码规范**：👉 [05_设施与物联网资产编码规范.md](./05_设施与物联网资产编码规范.md)
* **全厂端口、IP 与监控布线 (SSOT)**：👉 [09_全厂视频监控PoE网络布线与交换机端口线号施工规范.md](../02_requirements_and_plans/03_engineering_specs/09_全厂视频监控PoE网络布线与交换机端口线号施工规范.md)
* **边缘控制箱工程规范与傻瓜接线手册**：👉 [05 规范](../02_requirements_and_plans/03_engineering_specs/05_水质调理区边缘控制箱与原位水质感知工程规范.md) · [06 规范](../02_requirements_and_plans/03_engineering_specs/06_温室立柱微气候边缘控制箱与立体气象感知工程规范.md) · [11 接线手册](../02_requirements_and_plans/03_engineering_specs/11_边缘控制箱盘内接线表与传感器傻瓜化接线施工手册.md)
* **正门 PoE 电磁门禁与云边联动**：👉 [10_正门PoE电磁门禁控制接线与云边联动技术规范.md](../02_requirements_and_plans/03_engineering_specs/10_正门PoE电磁门禁控制接线与云边联动技术规范.md)
* **视频监控与流媒体微服务**：👉 [09_video_streaming_service/README.md](../04_subsystems/09_video_streaming_service/README.md)
* **第一期总工程预算与采购总台账**：👉 [00_第一期总工程预算与采购总台账.md](../02_requirements_and_plans/02_procurement_and_boms/00_第一期总工程预算与采购总台账.md)
