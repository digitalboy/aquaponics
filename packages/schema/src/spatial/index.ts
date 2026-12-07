/**
 * =========================================================================
 * @aquaponics/schema/spatial · 光明基地 (B3 + B2) Three.js 三维空间数据契约
 * 坐标系约定（Three.js 标准右手坐标系，单位：米 m）：
 *   - 原点 (0, 0, 0)：总场地西北角地面（B3 主生产大棚西北角外角基准点）
 *   - +X 轴：向东（沿 SketchUp 红轴，从 B3 指向东侧的 B2）
 *   - +Y 轴：竖直向上（地面 y = 0）
 *   - +Z 轴：向南（俯视图上北 -Z、下南 +Z、左西 -X、右东 +X）
 * =========================================================================
 */
import { z } from 'zod';

const ISO_UTC_MS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export const MeasurementStatusEnum = z.enum([
  'confirmed',           // 现场实测或 CAD/SketchUp 明确确认
  'estimated',           // 现场目测估算，待精确复核
  'pending_measurement', // 尚未测量，待补全
]);

export const DimensionValueSchema = z.object({
  value_m: z.number().nonnegative().nullable(),
  status: MeasurementStatusEnum,
  note: z.string().optional(),
});

export const Pose3DSchema = z.object({
  x_m: z.number().nullable(),
  y_m: z.number().default(0),
  z_m: z.number().nullable(),
  yaw_deg: z.number().default(0),
  status: MeasurementStatusEnum,
  note: z.string().optional(),
});

export const WallSideEnum = z.enum(['north', 'south', 'east', 'west']);

export const WallOpeningSchema = z.object({
  opening_id: z.string(),
  kind: z.enum(['door', 'wet_pad', 'exhaust_fan_bank', 'air_shower']),
  name: z.string(),
  wall: WallSideEnum,
  offset_along_wall_m: DimensionValueSchema,
  width_m: DimensionValueSchema,
  height_m: DimensionValueSchema,
  thickness_m: DimensionValueSchema.optional(), // 墙体开口/附属构件厚度（如湿帘 0.16m）
  sill_height_m: DimensionValueSchema.optional(),
  mount_side: z.enum(['center', 'inner', 'outer']).optional(),
  slide_open_direction: z.enum(['north', 'south', 'east', 'west']).optional(),
});

export const ColumnGridSchema = z.object({
  bay_spacing_x_m: DimensionValueSchema,  // 沿 X 轴柱距（开间）
  span_spacing_z_m: DimensionValueSchema, // 沿 Z 轴跨度（跨距）
  column_section_m: z.tuple([z.number().positive(), z.number().positive()]).optional(),
  x_positions_m: z.array(z.number().nonnegative()).optional(), // 内部立柱相对建筑原点 X 中心坐标列表
  z_positions_m: z.array(z.number().nonnegative()).optional(), // 内部立柱相对建筑原点 Z 中心坐标列表（支持非均匀跨距）
  note: z.string().optional(),
});

export const BuildingEnvelopeSchema = z.object({
  building_id: z.enum(['B2', 'B3']),
  name: z.string(),
  role: z.string(),
  origin_m: z.object({
    x_m: z.number(),
    y_m: z.number().default(0),
    z_m: z.number(),
  }),
  length_x_m: DimensionValueSchema,
  width_z_m: DimensionValueSchema,
  eave_height_m: DimensionValueSchema,   // 横梁/檐口高度
  ridge_height_m: DimensionValueSchema,  // 屋脊最高点
  column_grid: ColumnGridSchema,
  wall_thickness_m: DimensionValueSchema.optional(), // 四周外墙厚度（如 0.12m）
  perimeter_columns: z
    .object({
      section_m: z.tuple([z.number().positive(), z.number().positive()]),
      spacing_m: DimensionValueSchema,
      secondary_section_m: z.tuple([z.number().positive(), z.number().positive()]).optional(),
      secondary_align: z.enum(['inner', 'outer', 'center']).optional(),
      ew_wall_count_incl_corners: z.number().int().positive().optional(),
      ns_wall_count_excl_corners: z.number().int().positive().optional(),
      note: z.string().optional(),
    })
    .optional(),
  openings: z.array(WallOpeningSchema).default([]),
});

const BaseSpatialObject = {
  object_id: z.string(),
  building_id: z.enum(['B2', 'B3']),
  name: z.string(),
  pose: Pose3DSchema,
  note: z.string().optional(),
};

export const SpatialObjectSchema = z.discriminatedUnion('kind', [
  z.object({
    ...BaseSpatialObject,
    kind: z.literal('walkway'),
    length_m: DimensionValueSchema,
    width_m: DimensionValueSchema,
    curb_trough_width_each_side_m: DimensionValueSchema.optional(),
    surface: z.string().default('brick'),
  }),
  z.object({
    ...BaseSpatialObject,
    kind: z.literal('cable_trough'),
    material: z.string().default('pvc'),
    length_m: DimensionValueSchema,
    width_m: DimensionValueSchema,
    height_m: DimensionValueSchema,
  }),
  z.object({
    ...BaseSpatialObject,
    kind: z.literal('hydro_raceway'),
    unit_id: z.string().optional(),
    count: z.number().int().positive(),
    length_m: DimensionValueSchema,
    width_m: DimensionValueSchema,
    height_m: DimensionValueSchema,
    aisle_gap_m: DimensionValueSchema.optional(),
  }),
  z.object({
    ...BaseSpatialObject,
    kind: z.literal('fish_tank_round'),
    unit_id: z.string().optional(),
    count: z.number().int().positive(),
    diameter_m: DimensionValueSchema,
    height_m: DimensionValueSchema,
    tank_spacing_m: DimensionValueSchema.optional(),
    edge_clearance_m: DimensionValueSchema.optional(),
    paired_filter_box: z
      .object({
        count: z.number().int().positive(),
        length_m: DimensionValueSchema,
        width_m: DimensionValueSchema,
        height_m: DimensionValueSchema,
        offset_x_m: z.number().optional(), // 相对鱼池圆心 X 偏移（未填默认 0）
        offset_z_m: z.number().optional(), // 相对鱼池圆心 Z 偏移（未填默认在正南）
        yaw_deg: z.number().optional(),    // 过滤箱旋转角度（顺时针为正）
      })
      .optional(),
  }),
  z.object({
    ...BaseSpatialObject,
    kind: z.literal('cold_room'),
    length_m: DimensionValueSchema,
    width_m: DimensionValueSchema,
    height_m: DimensionValueSchema,
  }),
  z.object({
    ...BaseSpatialObject,
    kind: z.literal('water_treatment'),
    length_m: DimensionValueSchema,
    width_m: DimensionValueSchema,
    height_m: DimensionValueSchema,
    components: z
      .array(
        z.object({
          id: z.string(),
          shape: z.enum(['cylinder', 'box']),
          x_m: z.number(),
          z_m: z.number(),
          diameter_m: z.number().positive().optional(),
          length_m: z.number().positive().optional(),
          width_m: z.number().positive().optional(),
          height_m: z.number().positive().optional(),
          status: MeasurementStatusEnum,
          note: z.string().optional(),
        }),
      )
      .optional(),
  }),
  z.object({
    ...BaseSpatialObject,
    kind: z.literal('cabinet'),
    panel_id: z.string().optional(),
    width_m: DimensionValueSchema,
    depth_m: DimensionValueSchema,
    height_m: DimensionValueSchema,
  }),
  z.object({
    ...BaseSpatialObject,
    kind: z.literal('camera_mount'),
    cam_id: z.string(),
    pitch_deg: z.number().default(-15),
    fov_deg: z.number().positive().default(70), // 水平视场角 HFOV（DS-2CD1245-LA 4mm 镜头为 70°）
  }),
  z.object({
    ...BaseSpatialObject,
    kind: z.literal('water_well'),
    diameter_m: DimensionValueSchema,
    depth_m: DimensionValueSchema,
  }),
  z.object({
    ...BaseSpatialObject,
    kind: z.literal('equipment_unit'),
    length_m: DimensionValueSchema,
    width_m: DimensionValueSchema,
    height_m: DimensionValueSchema.optional(),
  }),
  z.object({
    ...BaseSpatialObject,
    kind: z.literal('circulation_fan_row'),
    count: z.number().int().positive(),
    fan_diameter_m: DimensionValueSchema,
    fan_length_m: DimensionValueSchema,
    spacing_x_m: DimensionValueSchema,
    blow_direction: z
      .enum(['north', 'south', 'east', 'west', 'pending_confirmation'])
      .default('pending_confirmation'),
  }),
  z.object({
    ...BaseSpatialObject,
    kind: z.literal('utility_zone'),
    length_m: DimensionValueSchema,
    width_m: DimensionValueSchema,
    height_m: DimensionValueSchema.optional(),
    wall_thickness_m: DimensionValueSchema.optional(),
    door_opening: z
      .object({
        wall: WallSideEnum,
        width_m: DimensionValueSchema,
        height_m: DimensionValueSchema,
        clearance_from_east_m: DimensionValueSchema.optional(),
      })
      .optional(),
  }),
]);

export const SiteSpatialModelSchema = z.object({
  schema_version: z.string(),
  site_id: z.string(),
  site_name: z.string(),
  calibrated_at_utc: z.string().regex(ISO_UTC_MS_RE),
  base_elevation_m: DimensionValueSchema.optional(), // 基地基准海拔高度（用于微气象、大气压与溶氧饱和度计算；3D相对建模仍以地面y=0为基准）
  coordinate_system: z.object({
    handedness: z.literal('right_handed_y_up'),
    unit: z.literal('meter'),
    origin_description: z.string(),
    axes_mapping: z.object({
      plus_x: z.string(),
      plus_y: z.string(),
      plus_z: z.string(),
    }),
  }),
  buildings: z.array(BuildingEnvelopeSchema),
  objects: z.array(SpatialObjectSchema),
});

export type SiteSpatialModel = z.infer<typeof SiteSpatialModelSchema>;

/** 导出标准 JSON Schema (供 Three.js 前端与外部建模脚本校验使用) */
export function exportSpatialJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(SiteSpatialModelSchema) as Record<string, unknown>;
}

export const AssetRegistryEntrySchema = z.object({
  asset_id: z.string(),
  category: z.enum(['fish_tank', 'hydro_raceway', 'water_treatment', 'water_source', 'equipment', 'facility', 'cabinet', 'camera']),
  name_zh: z.string(),
  spatial_object_id: z.string(),
  spatial_index: z.number().int().nonnegative().optional(),
  component_id: z.string().optional(),
  feishu_aliases: z.array(z.string()).optional(),
  d1_cam_id: z.string().optional(),
  panel_id: z.string().optional(),
  /** 静态物理材质（如 "PP板"、"透水砖"、"轻质灰砖"），待逐步补充 */
  material: z.string().optional(),
  /** 设施内部构造大样图引用路径（如 "details/B3-CONDITIONING-TANK-SE.json"），待逐步补充 */
  detail_ref: z.string().optional(),
  /** 是否为大棚原有/利旧设备 */
  legacy_origin: z.boolean().optional(),
  /** 图纸完备状态：documented=已有详图, missing_legacy=原有设备暂无图纸, pending=待补图 */
  drawing_status: z.enum(['documented', 'missing_legacy', 'pending']).optional(),
  /** 运维与补图备注 */
  note: z.string().optional(),
});

export const AssetRegistrySchema = z.object({
  registry_version: z.string(),
  site_id: z.string(),
  site_name: z.string(),
  calibrated_at_utc: z.string().regex(ISO_UTC_MS_RE),
  numbering_rules: z.record(z.string(), z.string()),
  assets: z.array(AssetRegistryEntrySchema),
});

export type SpatialBuilding = SiteSpatialModel['buildings'][number];
export type SpatialObject = SiteSpatialModel['objects'][number];
export type AssetRegistryEntry = z.infer<typeof AssetRegistryEntrySchema>;
export type AssetRegistry = z.infer<typeof AssetRegistrySchema>;

/**
 * 动设备与易损配件维保台账契约 (equipment_ledger_*.json)
 * 专门存放水泵、罗茨风机、冷库压缩机等有服役寿命与备件需求的设备，与空间几何解耦
 */
export const EquipmentLedgerEntrySchema = z.object({
  equipment_id: z.string().min(1), // 如 "B3-BLOWER-01"
  location_asset_id: z.string().min(1), // 所在设施标准编码，如 "B3-BLOWER-ROOM-01"
  name_zh: z.string().min(1),
  category: z.enum(['blower', 'pump', 'chiller', 'aerator', 'microscreen', 'dosing', 'other']),
  brand_model: z.string().min(1),
  rated_power_kw: z.number().positive().nullable(),
  voltage_v: z.union([z.literal(220), z.literal(380)]).nullable().optional(),
  rated_airflow_m3_min: z.number().positive().nullable().optional(),
  rated_pressure_kpa: z.number().positive().nullable().optional(),
  purchased_at_utc: z.string().regex(ISO_UTC_MS_RE).nullable().optional(),
  commissioned_at_utc: z.string().regex(ISO_UTC_MS_RE).nullable().optional(),
  date_status: MeasurementStatusEnum.default('estimated'),
  expected_life_months: z.number().int().positive().nullable().optional(),
  spare_parts: z.array(z.string()).optional().default([]),
  status: z.enum(['in_service', 'standby', 'maintenance', 'retired']).default('in_service'),
  note: z.string().optional(),
});

export const EquipmentLedgerSchema = z.object({
  ledger_version: z.string(),
  site_id: z.string(),
  updated_at_utc: z.string().regex(ISO_UTC_MS_RE),
  todo_notes: z.array(z.string()).optional().default([]),
  equipments: z.array(EquipmentLedgerEntrySchema),
});

export type EquipmentLedgerEntry = z.infer<typeof EquipmentLedgerEntrySchema>;
export type EquipmentLedger = z.infer<typeof EquipmentLedgerSchema>;
