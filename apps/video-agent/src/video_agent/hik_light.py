"""海康摄像机补光灯 ISAPI 控制模块（夜间陌生人威慑闪烁 + 员工识别成功双闪确认）。

经验教训备注：
海康双光机在 IrcutFilterType=auto 时，白天光敏判定为日间模式会硬件屏蔽 colorVuWhiteLight 补光灯输出
（ISAPI 仍返回 200 OK 但灯珠不亮）。白天触发白光反馈时，必须先临时将 ircutFilter 切至 night，
闪完后在 finally 中无条件恢复为 auto 与 eventIntelligence。
"""

import asyncio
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
    force_night_ircut: bool = False,
) -> None:
    """共享的白光闪烁驱动，结束后强制恢复 eventIntelligence 智能双光模式（及 ircut auto）。"""
    if not cam_ip or not password or cam_id in _ACTIVE_FLASH_CAMS:
        return

    _ACTIVE_FLASH_CAMS.add(cam_id)
    light_url = f"http://{cam_ip}/ISAPI/Image/channels/1/supplementLight"
    ircut_url = f"http://{cam_ip}/ISAPI/Image/channels/1/ircutFilter"
    auth = httpx.DigestAuth(user, password)
    headers = {"Content-Type": "application/xml"}
    xml_on = _manual_white_light_xml(brightness)
    xml_off = _manual_white_light_xml(0)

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
        # 无论中途是否超时或异常，必须恢复 eventIntelligence 与 ircut auto，避免摄像头长期停留在异常模式
        try:
            async with httpx.AsyncClient(timeout=5.0, auth=auth) as client:
                await client.put(light_url, content=_EVENT_INTELLIGENCE_XML, headers=headers)
                if force_night_ircut:
                    await client.put(ircut_url, content=_IRCUT_AUTO_XML, headers=headers)
        except Exception as restore_exc:
            logger.warning("Failed to restore light/ircut on %s (%s): %s", cam_id, cam_ip, restore_exc)
        _ACTIVE_FLASH_CAMS.discard(cam_id)


async def flash_stranger_white_light(
    cam_id: str,
    cam_ip: str,
    user: str,
    password: str,
    cycles: int = 3,
    interval_sec: float = 1.0,
) -> None:
    """夜间陌生人威慑：100% 亮度慢闪 3 次。"""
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
        force_night_ircut=False,
    )


async def flash_staff_confirm_light(
    cam_id: str,
    cam_ip: str,
    user: str,
    password: str,
    is_night: bool = False,
) -> None:
    """员工识别成功正向确认：轻快双闪（亮 0.35s -> 灭 0.25s -> 亮 0.35s），白天临时切 ircut=night 点亮白光。"""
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
        force_night_ircut=not is_night,
    )
