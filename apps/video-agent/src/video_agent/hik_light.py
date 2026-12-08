"""海康摄像机补光灯 ISAPI 控制模块与夜间陌生人防抖照明状态机。

经验教训备注：
1. 海康双光机在 IrcutFilterType=auto 时，白天光敏判定为日间模式会硬件屏蔽 colorVuWhiteLight 补光灯输出
   （ISAPI 仍返回 200 OK 但灯珠不亮）。白天触发白光反馈时，必须先临时将 ircutFilter 切至 night，
   闪完后在 finally 中无条件恢复为 auto 与 eventIntelligence。
2. 夜晚不需要长明灯，闲置待机时应恢复为纯红外夜视 (irLight)，避免海康自身 eventIntelligence 误亮白光。
3. 陌生人长期坐在门口或晃悠时，必须采用“在场只续期不重复开关 + 30s 离场延时熄灯 + 10 分钟最长亮灯冷却”
   状态机，并在亮灯转彩色后若识别出熟人立即撤销照明转为双闪。
"""

import asyncio
from dataclasses import dataclass
import logging

import httpx

logger = logging.getLogger("video-agent.hik-light")

_ACTIVE_FLASH_CAMS: set[str] = set()

_IRCUT_NIGHT_XML = (
    '<?xml version="1.0" encoding="UTF-8"?>'
    '<IrcutFilter version="2.0" xmlns="http://www.hikvision.com/ver20/XMLSchema">'
    "<IrcutFilterType>night</IrcutFilterType>"
    "</IrcutFilter>"
)

_IRCUT_AUTO_XML = (
    '<?xml version="1.0" encoding="UTF-8"?>'
    '<IrcutFilter version="2.0" xmlns="http://www.hikvision.com/ver20/XMLSchema">'
    "<IrcutFilterType>auto</IrcutFilterType>"
    "</IrcutFilter>"
)

_IR_LIGHT_XML = """<?xml version="1.0" encoding="UTF-8"?>
<SupplementLight version="2.0" xmlns="http://www.hikvision.com/ver20/XMLSchema">
<supplementLightMode>irLight</supplementLightMode>
<mixedLightBrightnessRegulatMode>auto</mixedLightBrightnessRegulatMode>
<whiteLightBrightness>100</whiteLightBrightness>
<irLightBrightness>100</irLightBrightness>
</SupplementLight>"""

_EVENT_INTELLIGENCE_XML = """<?xml version="1.0" encoding="UTF-8"?>
<SupplementLight version="2.0" xmlns="http://www.hikvision.com/ver20/XMLSchema">
<supplementLightMode>eventIntelligence</supplementLightMode>
<mixedLightBrightnessRegulatMode>auto</mixedLightBrightnessRegulatMode>
<whiteLightBrightness>100</whiteLightBrightness>
<irLightBrightness>100</irLightBrightness>
<EventIntelligenceModeCfg>
<brightnessRegulatMode>auto</brightnessRegulatMode>
<whiteLightBrightness>100</whiteLightBrightness>
<irLightBrightness>100</irLightBrightness>
<associatedVMDHuman>true</associatedVMDHuman>
</EventIntelligenceModeCfg>
</SupplementLight>"""


def _manual_white_light_xml(brightness: int) -> str:
    val = max(0, min(100, int(brightness)))
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<SupplementLight version="2.0" xmlns="http://www.hikvision.com/ver20/XMLSchema">'
        "<supplementLightMode>colorVuWhiteLight</supplementLightMode>"
        "<mixedLightBrightnessRegulatMode>manual</mixedLightBrightnessRegulatMode>"
        f"<whiteLightBrightness>{val}</whiteLightBrightness>"
        "<irLightBrightness>100</irLightBrightness>"
        "</SupplementLight>"
    )


async def _flash_white_light(
    cam_id: str,
    cam_ip: str,
    user: str,
    password: str,
    cycles: int,
    on_sec: float,
    off_sec: float,
    brightness: int,
    label: str,
    is_night: bool,
) -> None:
    """共享的白光闪烁驱动，结束后夜间恢复纯红外 (irLight)，白天恢复 eventIntelligence + ircut auto。"""
    if not cam_ip or not password or cam_id in _ACTIVE_FLASH_CAMS:
        return

    _ACTIVE_FLASH_CAMS.add(cam_id)
    light_url = f"http://{cam_ip}/ISAPI/Image/channels/1/supplementLight"
    ircut_url = f"http://{cam_ip}/ISAPI/Image/channels/1/ircutFilter"
    auth = httpx.DigestAuth(user, password)
    headers = {"Content-Type": "application/xml"}
    xml_on = _manual_white_light_xml(brightness)
    xml_off = _manual_white_light_xml(0)
    force_night_ircut = not is_night
    restore_xml = _IR_LIGHT_XML if is_night else _EVENT_INTELLIGENCE_XML

    try:
        async with httpx.AsyncClient(timeout=5.0, auth=auth) as client:
            if force_night_ircut:
                res_ir = await client.put(ircut_url, content=_IRCUT_NIGHT_XML, headers=headers)
                res_ir.raise_for_status()
                await asyncio.sleep(0.10)

            for i in range(cycles):
                res_on = await client.put(light_url, content=xml_on, headers=headers)
                res_on.raise_for_status()
                await asyncio.sleep(on_sec)

                res_off = await client.put(light_url, content=xml_off, headers=headers)
                res_off.raise_for_status()
                if i < cycles - 1:
                    await asyncio.sleep(off_sec)
        logger.info(
            "White-light %s completed: cam=%s ip=%s cycles=%d brightness=%d",
            label,
            cam_id,
            cam_ip,
            cycles,
            brightness,
        )
    except Exception as exc:
        logger.warning("Failed to flash white light (%s) on %s (%s): %s", label, cam_id, cam_ip, exc)
    finally:
        try:
            async with httpx.AsyncClient(timeout=5.0, auth=auth) as client:
                await client.put(light_url, content=restore_xml, headers=headers)
                if force_night_ircut:
                    await client.put(ircut_url, content=_IRCUT_AUTO_XML, headers=headers)
        except Exception as restore_exc:
            logger.warning("Failed to restore light/ircut on %s (%s): %s", cam_id, cam_ip, restore_exc)
        _ACTIVE_FLASH_CAMS.discard(cam_id)


async def set_stranger_floodlight(
    cam_id: str,
    cam_ip: str,
    user: str,
    password: str,
    enable: bool,
    is_night: bool = True,
) -> bool:
    """
    开启或关闭夜间持续照明白光灯（关闭时恢复纯红外 irLight 或白天智能模式）。
    经验教训：大棚夜间若周围有强路灯/逆光，海康双光机在 IrcutFilterType=auto 下会判定为白天彩色模式
    并硬件屏蔽 colorVuWhiteLight 输出；因此开启白光前必须强制将 ircutFilter 切为 night，熄灭后再恢复 auto。
    """
    if not cam_ip or not password:
        return False
    light_url = f"http://{cam_ip}/ISAPI/Image/channels/1/supplementLight"
    ircut_url = f"http://{cam_ip}/ISAPI/Image/channels/1/ircutFilter"
    auth = httpx.DigestAuth(user, password)
    headers = {"Content-Type": "application/xml"}
    xml_body = _manual_white_light_xml(100) if enable else (_IR_LIGHT_XML if is_night else _EVENT_INTELLIGENCE_XML)
    try:
        async with httpx.AsyncClient(timeout=5.0, auth=auth) as client:
            if enable:
                res_ir = await client.put(ircut_url, content=_IRCUT_NIGHT_XML, headers=headers)
                res_ir.raise_for_status()
                await asyncio.sleep(0.10)
            res = await client.put(light_url, content=xml_body, headers=headers)
            res.raise_for_status()
            if not enable:
                await client.put(ircut_url, content=_IRCUT_AUTO_XML, headers=headers)
        logger.info("Night floodlight %s: cam=%s ip=%s", "ON" if enable else "OFF", cam_id, cam_ip)
        return True
    except Exception as exc:
        logger.warning("Failed to set floodlight (%s) on %s (%s): %s", enable, cam_id, cam_ip, exc)
        return False


async def flash_stranger_white_light(
    cam_id: str,
    cam_ip: str,
    user: str,
    password: str,
    cycles: int = 3,
    interval_sec: float = 1.0,
) -> None:
    """夜间陌生人威慑：100% 亮度慢闪 3 次，结束后恢复纯红外。"""
    await _flash_white_light(
        cam_id=cam_id,
        cam_ip=cam_ip,
        user=user,
        password=password,
        cycles=cycles,
        on_sec=interval_sec,
        off_sec=interval_sec,
        brightness=100,
        label="stranger-deterrence",
        is_night=True,
    )


async def flash_staff_confirm_light(
    cam_id: str,
    cam_ip: str,
    user: str,
    password: str,
    is_night: bool = False,
) -> None:
    """员工识别成功正向确认：轻快双闪（亮 0.35s -> 灭 0.25s -> 亮 0.35s），夜间柔和 50% 亮度并恢复纯红外。"""
    await _flash_white_light(
        cam_id=cam_id,
        cam_ip=cam_ip,
        user=user,
        password=password,
        cycles=2,
        on_sec=0.35,
        off_sec=0.25,
        brightness=50 if is_night else 100,
        label="staff-confirm",
        is_night=is_night,
    )


@dataclass
class _CamLightState:
    lit: bool = False
    lit_since_mono: float = 0.0
    expire_mono: float = 0.0
    cooldown_until_mono: float = 0.0
    last_loiter_alert_mono: float = 0.0


class NightStrangerLightController:
    """
    夜间陌生人照明防抖状态机：
    - 陌生人到达 -> 开白灯，设定 30s 离场熄灯倒计时；
    - 持续在场（坐着/晃悠） -> 只续期 expire_mono，不重复发送开关灯命令；
    - 滞留超 3 分钟 -> 触发升级告警（之后每 10 分钟提醒一次）；
    - 单次连续亮灯达 10 分钟 -> 强制熄灯进入 2 分钟冷却（防误检长明灯）；
    - 亮灯变彩色后若认出熟人 -> 立即撤销照明，转交熟人双闪。
    """

    def __init__(
        self,
        hold_sec: float = 30.0,
        max_duration_sec: float = 600.0,
        rest_cooldown_sec: float = 120.0,
        loiter_alert_sec: float = 180.0,
        loiter_repeat_sec: float = 600.0,
    ) -> None:
        self.hold_sec = hold_sec
        self.max_duration_sec = max_duration_sec
        self.rest_cooldown_sec = rest_cooldown_sec
        self.loiter_alert_sec = loiter_alert_sec
        self.loiter_repeat_sec = loiter_repeat_sec
        self._states: dict[str, _CamLightState] = {}

    def is_lit(self, cam_id: str) -> bool:
        st = self._states.get(cam_id)
        return bool(st and st.lit)

    def on_stranger_seen(self, cam_id: str, now_mono: float) -> tuple[bool, bool]:
        """
        记录陌生人出现，返回 (should_turn_on_light, should_send_loiter_alert)。
        """
        st = self._states.setdefault(cam_id, _CamLightState())
        if not st.lit:
            if st.cooldown_until_mono > now_mono:
                return False, False
            st.lit = True
            st.lit_since_mono = now_mono
            st.expire_mono = now_mono + self.hold_sec
            st.last_loiter_alert_mono = 0.0
            return True, False

        # 已处于亮灯状态：仅续期离场倒计时
        st.expire_mono = now_mono + self.hold_sec
        elapsed = now_mono - st.lit_since_mono
        should_loiter = False
        if elapsed >= self.loiter_alert_sec:
            if st.last_loiter_alert_mono == 0.0 or (now_mono - st.last_loiter_alert_mono) >= self.loiter_repeat_sec:
                st.last_loiter_alert_mono = now_mono
                should_loiter = True
        return False, should_loiter

    def on_staff_seen(self, cam_id: str) -> bool:
        """若当前正在陌生人照明中突然识别出熟人，撤销照明状态（返回 True 表示原本在亮灯）。"""
        st = self._states.get(cam_id)
        if st and st.lit:
            st.lit = False
            st.expire_mono = 0.0
            return True
        return False

    def tick_timeouts(self, now_mono: float) -> list[tuple[str, str]]:
        """检查离场超时或最长亮灯保护，返回需要关灯的 [(cam_id, reason)]。"""
        to_turn_off: list[tuple[str, str]] = []
        for cam_id, st in self._states.items():
            if not st.lit:
                continue
            if (now_mono - st.lit_since_mono) >= self.max_duration_sec:
                st.lit = False
                st.expire_mono = 0.0
                st.cooldown_until_mono = now_mono + self.rest_cooldown_sec
                to_turn_off.append((cam_id, "max_duration_rest"))
            elif now_mono >= st.expire_mono:
                st.lit = False
                st.expire_mono = 0.0
                to_turn_off.append((cam_id, "idle_timeout"))
        return to_turn_off

    def reset_all(self) -> list[str]:
        """夜间布防结束切回白天时重置所有状态，返回原本亮灯中的 cam_id 列表。"""
        lit_cams = [cam_id for cam_id, st in self._states.items() if st.lit]
        self._states.clear()
        return lit_cams
