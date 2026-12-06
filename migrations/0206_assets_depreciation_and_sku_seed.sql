-- 增加折旧周期（单位：月，NULL 表示耗材或暂不计折旧），并从飞书审批中补录明确 SKU 与历史购置信息
ALTER TABLE assets ADD COLUMN depreciation_months INTEGER;

-- 为已有固定设施与设备设置参考折旧周期（月）
UPDATE assets
SET depreciation_months = CASE
  WHEN category IN ('fish_tank', 'hydro_raceway', 'water_treatment', 'water_source', 'facility') THEN 120
  WHEN category IN ('cabinet', 'equipment', 'power_ctrl') THEN 60
  WHEN category IN ('camera', 'hand_tool', 'lab_instrument') THEN 36
  ELSE NULL
END;

-- 回填已有 B3-AP-CTRL 主控制柜明确单据信息（2026-10-21 仿威图机柜）
UPDATE assets
SET brand = '定制仿威图九折机柜',
    model = '600×1200×730mm 五折配电柜',
    purchased_at_utc = '2026-10-21T00:00:00.000Z',
    acquisition_cost = 530.00,
    completeness_status = 'complete',
    depreciation_months = 120,
    updated_at_utc = '2026-12-06T19:20:00.000Z'
WHERE id = 'B3-AP-CTRL';

-- 回填已有 GM01-TOOL-2612-001 网线压线钳明确单据信息（2026-10-31 山泽）
UPDATE assets
SET name = '山泽省力棘轮网线压线钳',
    brand = '山泽 (SAMZHE)',
    model = '8P/6P两用省力棘轮款',
    purchased_at_utc = '2026-10-31T00:00:00.000Z',
    acquisition_cost = 30.69,
    completeness_status = 'complete',
    depreciation_months = 36,
    source_note = '飞书审批补录：2026-10-31 张扬采购',
    updated_at_utc = '2026-12-06T19:20:00.000Z'
WHERE id = 'GM01-TOOL-2612-001';

-- 3 个定制边缘控制箱（一物一码，单价 480 / 3 = 160 元，60个月折旧）
INSERT INTO assets (
  id, site_code, asset_scope, name, category, category_label, quantity,
  brand, model, purchased_at_utc, acquisition_cost, depreciation_months,
  completeness_status, lifecycle_status, source_note, reported_by_name, created_at_utc, updated_at_utc
) VALUES
  ('B3-AP-EDGE-01', 'GM01', 'equipment', 'B3 · 进水调理池边缘控制箱 (AP-EDGE-01)', 'cabinet', '电气控制柜', 1, '定制户外防雨斜顶喷塑箱', '300×500×200mm (1.0mm冷轧)', '2026-12-03T00:00:00.000Z', 160.00, 60, 'complete', 'in_use', '电路柜:AP-EDGE-01 | 飞书审批 2026-12-03 张扬采购', '飞书审批同步', '2026-12-06T19:20:00.000Z', '2026-12-06T19:20:00.000Z'),
  ('B3-AP-EDGE-02', 'GM01', 'equipment', 'B3 · 东南调理池边缘控制箱 (AP-EDGE-02)', 'cabinet', '电气控制柜', 1, '定制户外防雨斜顶喷塑箱', '300×500×200mm (1.0mm冷轧)', '2026-12-03T00:00:00.000Z', 160.00, 60, 'complete', 'in_use', '电路柜:AP-EDGE-02 | 飞书审批 2026-12-03 张扬采购', '飞书审批同步', '2026-12-06T19:20:00.000Z', '2026-12-06T19:20:00.000Z'),
  ('B3-AP-EDGE-03', 'GM01', 'equipment', 'B3 · 立柱微气候边缘控制箱 (AP-EDGE-03)', 'cabinet', '电气控制柜', 1, '定制户外防雨斜顶喷塑箱', '300×500×200mm (1.0mm冷轧)', '2026-12-03T00:00:00.000Z', 160.00, 60, 'complete', 'in_use', '电路柜:AP-EDGE-03 | 飞书审批 2026-12-03 张扬采购', '飞书审批同步', '2026-12-06T19:20:00.000Z', '2026-12-06T19:20:00.000Z')
ON CONFLICT(id) DO UPDATE SET
  brand = excluded.brand,
  model = excluded.model,
  purchased_at_utc = excluded.purchased_at_utc,
  acquisition_cost = excluded.acquisition_cost,
  depreciation_months = excluded.depreciation_months,
  completeness_status = excluded.completeness_status,
  updated_at_utc = excluded.updated_at_utc;

-- 弱电网络核心设备：火翼 24口全千兆 PoE 交换机（挂载于 B3-AP-CTRL）
INSERT INTO assets (
  id, site_code, asset_scope, parent_asset_id, name, category, category_label, quantity,
  brand, model, purchased_at_utc, acquisition_cost, depreciation_months,
  completeness_status, lifecycle_status, source_note, reported_by_name, created_at_utc, updated_at_utc
) VALUES (
  'GM01-ELEC-2611-001', 'GM01', 'equipment', 'B3-AP-CTRL',
  '火翼 24口全千兆PoE网管交换机', 'power_ctrl', '动力电气', 1,
  '火翼', '360W 24口千兆PoE+2千兆上联+2SFP', '2026-11-20T00:00:00.000Z', 464.00, 60,
  'complete', 'in_use', '飞书审批 2026-11-20 张扬采购', '飞书审批同步', '2026-12-06T19:20:00.000Z', '2026-12-06T19:20:00.000Z'
)
ON CONFLICT(id) DO NOTHING;

-- 明确 SKU 施工与调试工具（一物一码，36个月折旧）
INSERT INTO assets (
  id, site_code, asset_scope, name, category, category_label, quantity,
  brand, model, purchased_at_utc, acquisition_cost, depreciation_months,
  completeness_status, lifecycle_status, source_note, reported_by_name, created_at_utc, updated_at_utc
) VALUES
  ('GM01-TOOL-2610-001', 'GM01', 'tool', '精臣热转印智能标签打印机', 'hand_tool', '工具工器具', 1, '精臣 (NIIMBOT)', 'M2 (50mm)', '2026-10-21T00:00:00.000Z', 458.32, 36, 'complete', 'in_use', '飞书审批 2026-10-21 张扬采购', '飞书审批同步', '2026-12-06T19:20:00.000Z', '2026-12-06T19:20:00.000Z'),
  ('GM01-TOOL-2610-002', 'GM01', 'tool', '山泽网络巡线测线仪', 'hand_tool', '工具工器具', 1, '山泽 (SAMZHE)', '专业款(支持屏蔽/非屏蔽)', '2026-10-31T00:00:00.000Z', 27.01, 36, 'complete', 'in_use', '飞书审批 2026-10-31 张扬采购', '飞书审批同步', '2026-12-06T19:20:00.000Z', '2026-12-06T19:20:00.000Z'),
  ('GM01-TOOL-2611-001', 'GM01', 'tool', '硕方热转印线缆打码机', 'hand_tool', '工具工器具', 1, '硕方 (SUPVAN)', 'G18pro', '2026-11-01T00:00:00.000Z', 77.05, 36, 'complete', 'in_use', '飞书审批 2026-11-01 张扬采购', '飞书审批同步', '2026-12-06T19:20:00.000Z', '2026-12-06T19:20:00.000Z'),
  ('GM01-TOOL-2611-002', 'GM01', 'tool', '德力西航空铁皮剪/剥线钳 (直头)', 'hand_tool', '工具工器具', 1, '德力西 (DELIXI)', '可剥线直头款', '2026-11-03T00:00:00.000Z', 11.95, 36, 'complete', 'in_use', '飞书审批 2026-11-03 张扬采购(2把装拆分一物一码)', '飞书审批同步', '2026-12-06T19:20:00.000Z', '2026-12-06T19:20:00.000Z'),
  ('GM01-TOOL-2611-003', 'GM01', 'tool', '德力西航空铁皮剪/剥线钳 (弯头)', 'hand_tool', '工具工器具', 1, '德力西 (DELIXI)', '可剥线弯头款', '2026-11-03T00:00:00.000Z', 11.95, 36, 'complete', 'in_use', '飞书审批 2026-11-03 张扬采购(2把装拆分一物一码)', '飞书审批同步', '2026-12-06T19:20:00.000Z', '2026-12-06T19:20:00.000Z'),
  ('GM01-TOOL-2612-002', 'GM01', 'tool', '尚信物联光电隔离USB转485调试模块', 'hand_tool', '工具工器具', 1, '尚信物联', 'FT232RL隔离防雷款', '2026-12-03T00:00:00.000Z', 78.00, 36, 'complete', 'in_use', '飞书审批 2026-12-03 张扬采购', '飞书审批同步', '2026-12-06T19:20:00.000Z', '2026-12-06T19:20:00.000Z'),
  ('GM01-TOOL-2609-001', 'GM01', 'tool', '德力西12线激光红外水平仪', 'hand_tool', '工具工器具', 1, '德力西 (DELIXI)', '12线激光投线仪', '2026-09-15T00:00:00.000Z', 110.00, 36, 'complete', 'in_use', '飞书审批 张扬采购', '飞书审批同步', '2026-12-06T19:20:00.000Z', '2026-12-06T19:20:00.000Z')
ON CONFLICT(id) DO NOTHING;

-- 整箱网线耗材批次台账（按箱独立建档，用完标 retired，未开封标 idle，不计折旧周期）
INSERT INTO assets (
  id, site_code, asset_scope, name, category, category_label, quantity,
  brand, model, purchased_at_utc, acquisition_cost, depreciation_months,
  completeness_status, lifecycle_status, status_note, source_note, reported_by_name, created_at_utc, updated_at_utc
) VALUES
  ('GM01-CONS-2610-001', 'GM01', 'consumable', '超六类无氧纯铜千兆网线 (300m整箱)', 'consumable', '耗材配件', 1, '无氧纯铜工程线', '六类300m/箱', '2026-10-31T00:00:00.000Z', 600.06, NULL, 'complete', 'retired', '已全部敷设消耗完毕', '飞书审批 2026-10-31 张扬采购', '飞书审批同步', '2026-12-06T19:20:00.000Z', '2026-12-06T19:20:00.000Z'),
  ('GM01-CONS-2611-001', 'GM01', 'consumable', '超六类千兆屏蔽网线 058灰 (300m整箱)', 'consumable', '耗材配件', 1, '无氧铜058屏蔽款', '超六类屏蔽300m/箱(灰)', '2026-11-10T00:00:00.000Z', 786.03, NULL, 'complete', 'idle', '未开封整箱备品，存放于仓库', '飞书审批 2026-11-10 张扬采购', '飞书审批同步', '2026-12-06T19:20:00.000Z', '2026-12-06T19:20:00.000Z')
ON CONFLICT(id) DO NOTHING;
