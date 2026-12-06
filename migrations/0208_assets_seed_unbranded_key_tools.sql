-- 补录用户指定的重要工具/设备占位资产（先入账防丢失/防重买，completeness_status 标为 draft_discovered 待后续从订单补全品牌型号）
INSERT INTO assets (
  id, site_code, asset_scope, parent_asset_id, name, category, category_label, quantity,
  brand, model, purchased_at_utc, acquisition_cost, depreciation_months,
  completeness_status, lifecycle_status, status_note, source_note, reported_by_name, created_at_utc, updated_at_utc
) VALUES
  ('GM01-TOOL-2609-003', 'GM01', 'tool', NULL, '角磨机', 'hand_tool', '工具工器具', 1, NULL, NULL, NULL, 115.90, 36, 'draft_discovered', 'in_use', '待从采购订单补录品牌与型号', '飞书审批 张扬采购', '飞书审批同步', '2026-12-06T19:38:00.000Z', '2026-12-06T19:38:00.000Z'),
  ('GM01-TOOL-2609-004', 'GM01', 'tool', NULL, '激光测距仪', 'hand_tool', '工具工器具', 1, NULL, NULL, NULL, 64.00, 36, 'draft_discovered', 'in_use', '待从采购订单补录品牌与型号', '飞书审批 张扬采购', '飞书审批同步', '2026-12-06T19:38:00.000Z', '2026-12-06T19:38:00.000Z'),
  ('GM01-EQP-2609-001', 'GM01', 'equipment', NULL, '1.1kW 移动排污污水泵', 'equipment', '动设备 (风机/水泵)', 1, NULL, '1.1kW (带过滤网)', NULL, 597.00, 60, 'draft_discovered', 'in_use', '待从采购订单补录品牌与型号', '飞书审批 张扬采购(处理雨水/回流池积水)', '飞书审批同步', '2026-12-06T19:38:00.000Z', '2026-12-06T19:38:00.000Z'),
  ('GM01-CAM-2611-001', 'GM01', 'equipment', NULL, '4G太阳能旋转四镜头摄像头', 'camera', '视频监控机位', 1, NULL, '4G版 10倍变焦四镜头(免充流量)', '2026-11-01T00:00:00.000Z', 198.90, 36, 'draft_discovered', 'in_use', '待从采购订单补录品牌与型号及安装机位', '飞书审批 2026-11-01 张扬采购', '飞书审批同步', '2026-12-06T19:38:00.000Z', '2026-12-06T19:38:00.000Z'),
  ('GM01-ELEC-2610-005', 'GM01', 'equipment', 'B3-AP-CTRL', '8路光电隔离RS485集线器HUB', 'power_ctrl', '动力电气', 1, NULL, '8路全隔离防雷工业级', '2026-10-21T00:00:00.000Z', 220.00, 60, 'draft_discovered', 'in_use', '待从采购订单补录品牌与型号', '飞书审批 2026-10-21 张扬采购', '飞书审批同步', '2026-12-06T19:38:00.000Z', '2026-12-06T19:38:00.000Z')
ON CONFLICT(id) DO NOTHING;
