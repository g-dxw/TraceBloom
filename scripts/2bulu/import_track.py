#!/usr/bin/env python3
"""Bounded, browser-free 2bulu public-track import. One JSON input, one JSON output."""
from __future__ import annotations

import base64
from datetime import datetime, timezone
from html import unescape
import json
import math
import os
from pathlib import Path
import re
import select
import shutil
import subprocess
import sys
import time
from urllib.parse import quote, unquote, urlencode, urljoin, urlsplit, urlunsplit
from xml.sax.saxutils import escape, quoteattr

try:
    import requests
except ImportError:
    requests = None

ALLOWED_HOSTS = {"2bulu.com", "www.2bulu.com"}
TRACK_PATHS = {"/share/share_track.htm", "/track/track_detail.htm", "/track/track_detail_app.htm"}
API_PATHS = {"/track/get_track_positions_list.htm", "/track/get_track_marker_list_new.htm"}
ASSET_PATHS = {"/js/common/encryption.js", "/js/common/encryption_bg.wasm"}
CHALLENGE_PATHS = {"/.safeline/challenge/v2/api/issue", "/.safeline/challenge/v2/api/verify"}
MAX_RESPONSE_BYTES = 20 * 1024 * 1024
MAX_POINTS = 50_000
MAX_MARKERS = 10_000
USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36"


class ImportFailure(Exception):
    def __init__(self, code: str, message: str):
        self.code, self.message = code, message
        super().__init__(message)


def fail(code: str, message: str):
    raise ImportFailure(code, message)


def normalize_id(value: str) -> str:
    for _ in range(4):
        decoded = unquote(value)
        if decoded == value:
            break
        value = decoded
    if not value or len(value) > 512 or re.search(r"[\s\x00-\x1f\x7f]", value):
        fail("invalid_url", "链接中没有有效的轨迹编号。")
    return quote(value, safe="") if re.search(r"[/=+]", value) else value


def validate_track_url(value: str) -> tuple[str, str]:
    if not isinstance(value, str) or len(value) > 4096 or re.search(r"[\x00-\x20\x7f\\]", value):
        fail("invalid_url", "请输入有效的两步路轨迹链接。")
    try:
        url = urlsplit(value)
        valid_host = url.hostname in ALLOWED_HOSTS and url.netloc.lower() == url.hostname
        if url.scheme != "https" or not valid_host or url.username or url.password:
            fail("invalid_url", "仅支持两步路网站的 HTTPS 轨迹链接。")
    except ValueError:
        fail("invalid_url", "请输入有效的两步路轨迹链接。")
    path_id = re.fullmatch(r"/track/t-([^/?#]+)\.htm", url.path)
    if url.path not in TRACK_PATHS and not path_id:
        fail("invalid_url", "请复制两步路的轨迹分享页或轨迹详情页链接。")
    match = re.search(r"(?:^|&)(?:trackId|trackIdStr)=([^&#]+)", url.query)
    track_id = normalize_id(match.group(1) if match else path_id.group(1) if path_id else "")
    return urlunsplit((url.scheme, url.netloc.lower(), url.path, url.query, "")), track_id


def challenge_result(data: list[int]) -> list[int]:
    """Encode the supported v2 byte challenge's integer accumulator as base 64 digits."""
    if not isinstance(data, list) or not 1 <= len(data) <= 4096 or any(type(x) is not int or not 0 <= x <= 255 for x in data):
        fail("challenge_required", "两步路的安全验证格式已变化，请稍后重试或导入轨迹文件。")
    width = len(data)
    accumulator = 6 ** (6 + (width + sum(data)) % 6)
    if accumulator < 6666:
        accumulator *= width
    if accumulator > 0x3F940AA:
        accumulator //= width
    for index, byte in enumerate(data):
        accumulator = ((accumulator + byte ** 3) ^ index) ^ (byte + index)
    bits = max(1, (accumulator.bit_length() + 5) // 6)
    return [(accumulator >> (6 * place)) & 63 for place in reversed(range(bits))]


def is_challenge(status: int, body: bytes) -> bool:
    if status == 468:
        return True
    # Desktop business pages load Aliyun's login CAPTCHA SDK even when the
    # requested track is available. A library name is not a challenge response.
    source = re.sub(rb"<!--.*?-->", b"", body[:1024 * 1024], flags=re.S)
    for attributes, script in re.findall(rb"<script\b([^>]*)>(.*?)</script\s*>", source, re.I | re.S):
        if re.search(rb"\bsrc\s*=", attributes, re.I):
            continue
        # Inspect calls outside quoted strings and comments so explanatory text,
        # an SDK filename or a function declaration cannot trigger detection.
        tokens = re.finditer(
            rb"(?P<comment>//[^\r\n]*|/\*.*?\*/)|(?P<string>\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(?P<word>[$a-zA-Z_][$a-zA-Z_0-9]*)|(?P<symbol>[^\s])",
            script, re.S,
        )
        recent = []
        for token in tokens:
            if token.lastgroup == "comment":
                continue
            recent.append((token.lastgroup, token.group()))
            recent = recent[-3:]
            if len(recent) == 3 and recent[0] == ("word", b"SafeLineChallenge") and recent[1][1] == b"(" and recent[2][0] == "string" and recent[2][1][:1] in [b"'", b'"']:
                return True
    title = re.search(rb"<title\b[^>]*>(.*?)</title\s*>", source, re.I | re.S)
    security_title = title and re.search(r"安全验证|人机验证|访问验证|security verification|verify (?:that )?you are human", title.group(1).decode("utf-8", errors="replace"), re.I)
    # An explicit verification page with Aliyun UI remains a failed challenge;
    # this importer only implements the supported SafeLine level 1 protocol.
    return bool(security_title and re.search(rb"aliyunCaptcha|captcha-window-popup", source, re.I))


class Transport:
    def __init__(self):
        if requests is None:
            fail("missing_dependency", "轨迹链接服务尚未安装 Python requests 依赖。")
        self.session = requests.Session()
        self.session.headers.update({"User-Agent": USER_AGENT})
        # Preserve environment proxy/CA support, but never read ~/.netrc credentials.
        self.session.auth = lambda request: request
        proxy = os.environ.get("TRACEBLOOM_2BULU_PROXY", "").strip()
        if proxy:
            self.proxy_overrides = {"http": proxy, "https": proxy}
        else:
            self.proxy_overrides = None
        self.session.mount("https://", requests.adapters.HTTPAdapter(max_retries=0))
        self.deadline = time.monotonic() + 75
        self.count = 0

    def close(self):
        self.session.close()

    def request(self, method: str, target: str, *, json_body=None, headers=None, limit=MAX_RESPONSE_BYTES):
        parsed = urlsplit(target)
        allowed_path = parsed.path in API_PATHS | ASSET_PATHS | CHALLENGE_PATHS | TRACK_PATHS or parsed.path == "/" or re.fullmatch(r"/track/t-([^/?#]+)\.htm", parsed.path)
        if parsed.scheme != "https" or parsed.netloc not in ALLOWED_HOSTS or not allowed_path:
            fail("invalid_url", "网站跳转到了不支持的地址。")
        self.count += 1
        remaining = self.deadline - time.monotonic()
        if self.count > 12 or remaining <= 0:
            fail("timeout", "获取轨迹超时，请稍后重试。")
        try:
            with self.session.request(method, target, json=json_body, headers=headers, allow_redirects=False,
                                      timeout=(min(5, remaining), min(15, remaining)), proxies=self.proxy_overrides, stream=True) as response:
                size = 0
                chunks = []
                for chunk in response.iter_content(65536):
                    size += len(chunk)
                    if size > limit:
                        fail("too_large", "两步路响应过大，请改用轨迹文件导入。")
                    if time.monotonic() > self.deadline:
                        fail("timeout", "获取轨迹超时，请稍后重试。")
                    chunks.append(chunk)
                return response.status_code, response.headers, b"".join(chunks)
        except requests.Timeout:
            fail("timeout", "获取轨迹超时，请稍后重试。")
        except requests.RequestException:
            fail("upstream_error", "暂时无法连接两步路，请检查网络后重试。")

    def solve_challenge(self, origin: str, body: bytes):
        match = re.search(rb"SafeLineChallenge\(\s*['\"]([^'\"]{1,256})['\"]\s*,\s*\{[^}]*?['\"]?level['\"]?\s*:\s*['\"]?(\d+)", body, re.S)
        # The supported deployment sometimes passes only a client ID and takes
        # its level from the options declared nearby. Never silently escalate.
        if not match:
            identifier = re.search(rb"SafeLineChallenge\(\s*['\"]([^'\"]{1,256})['\"]", body)
            level = re.search(rb"\blevel\s*:\s*['\"]?(\d+)", body)
            if not identifier or not level or level.group(1) != b"1":
                fail("challenge_required", "两步路要求额外安全验证，请稍后重试或导入轨迹文件。")
            client_id = identifier.group(1).decode("ascii", errors="strict")
        else:
            if match.group(2) != b"1":
                fail("challenge_required", "两步路要求额外安全验证，请稍后重试或导入轨迹文件。")
            client_id = match.group(1).decode("ascii", errors="strict")
        issued = self.json_request("POST", origin + "/.safeline/challenge/v2/api/issue", {"client_id": client_id, "level": 1})
        challenge = issued.get("data") if isinstance(issued, dict) else None
        if not isinstance(challenge, dict) or not isinstance(challenge.get("issue_id"), str):
            fail("challenge_required", "两步路暂未通过安全验证，请稍后重试。")
        result = challenge_result(challenge.get("data"))
        verified = self.json_request("POST", origin + "/.safeline/challenge/v2/api/verify", {
            "issue_id": challenge["issue_id"], "result": result, "serials": [],
            "client": {"userAgent": "", "platform": "", "language": "", "vendor": "", "screen": [0, 0],
                       "visitorId": "", "score": 0, "target": []},
        })
        data = verified.get("data") if isinstance(verified, dict) else None
        token = data.get("jwt") if isinstance(data, dict) else None
        if not isinstance(data, dict) or data.get("verified") is not True or not isinstance(token, str) or not token or len(token) > 16384:
            fail("challenge_required", "两步路暂未通过安全验证，请稍后重试。")
        host = urlsplit(origin).hostname
        self.session.cookies.set("sl-challenge-jwt", token, domain=host, path="/", secure=True)
        self.session.cookies.set("sl-challenge-server", "local", domain=host, path="/", secure=True)

    def json_request(self, method: str, url: str, data):
        status, _, body = self.request(method, url, json_body=data, limit=1024 * 1024)
        if status != 200:
            fail("challenge_required", "两步路暂未通过安全验证，请稍后重试。")
        try:
            return json.loads(body)
        except (ValueError, UnicodeDecodeError):
            fail("challenge_required", "两步路的安全验证响应格式已变化。")

    def page(self, target: str):
        challenged = False
        for _ in range(4):
            status, headers, body = self.request("GET", target, limit=2 * 1024 * 1024)
            if is_challenge(status, body):
                if challenged:
                    fail("challenge_required", "两步路暂未通过安全验证，请稍后重试或导入轨迹文件。")
                self.solve_challenge("https://" + urlsplit(target).netloc, body)
                challenged = True
                status, headers, body = self.request("GET", target, limit=2 * 1024 * 1024)
                if is_challenge(status, body):
                    fail("challenge_required", "两步路暂未通过安全验证，请稍后重试或导入轨迹文件。")
            if status in {301, 302, 303, 307, 308}:
                location = headers.get("location", "")
                if re.search(r"login|signin", location, re.I):
                    fail("authentication_required", "这条轨迹需要登录两步路后访问，请改用轨迹文件导入。")
                target, _ = validate_track_url(urljoin(target, location))
                continue
            check_status(status, body)
            return target, body.decode("utf-8", errors="replace")
        fail("upstream_error", "两步路链接跳转次数过多，请复制最终轨迹页链接。")


def check_status(status: int, body: bytes):
    if is_challenge(status, body):
        fail("challenge_required", "两步路要求额外安全验证，请稍后重试或导入轨迹文件。")
    if status == 401:
        fail("authentication_required", "这条轨迹需要登录两步路后访问，请改用轨迹文件导入。")
    if status in {404, 410}:
        fail("not_found", "未找到这条轨迹，可能已删除或取消分享。")
    if not 200 <= status < 300:
        fail("upstream_error", "两步路暂时无法返回轨迹，请稍后重试。")


class Runtime:
    def __init__(self, transport: Transport, origin: str):
        node = os.environ.get("TRACEBLOOM_2BULU_NODE") or shutil.which("node")
        if not node:
            fail("missing_dependency", "轨迹链接服务尚未配置 Node.js。")
        sources = {}
        for name, limit in [("encryption.js", 1024 * 1024), ("encryption_bg.wasm", 8 * 1024 * 1024)]:
            status, headers, body = transport.request("GET", origin + "/js/common/" + name, limit=limit)
            check_status(status, body)
            if "text/html" in headers.get("content-type", "") or (name.endswith(".wasm") and not body.startswith(b"\x00asm")):
                fail("upstream_error", "两步路轨迹协议发生变化，请稍后重试。")
            sources[name] = base64.b64encode(body).decode("ascii")
        try:
            script = str(Path(__file__).with_name("runtime.mjs").resolve())
            version = subprocess.check_output([node, "--version"], env={"PATH": os.defpath}, timeout=3).decode("ascii").strip()
            match = re.fullmatch(r"v(\d+)\.(\d+)\.\d+", version)
            if not match or (int(match[1]), int(match[2])) < (22, 12):
                fail("missing_dependency", "轨迹链接服务需要 Node.js 22.12 或以上版本。")
            major, minor = int(match[1]), int(match[2])
            permission_flag = "--permission" if major >= 24 or (major == 23 and minor >= 5) or (major == 22 and minor >= 13) else "--experimental-permission"
            self.process = subprocess.Popen([node, permission_flag, "--allow-fs-read=" + script, script],
                                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                            env={"PATH": os.defpath, "TZ": "UTC", "LANG": "C.UTF-8"},
                                            cwd=Path(script).parent, text=True, encoding="utf-8", bufsize=1)
        except (OSError, subprocess.SubprocessError):
            fail("missing_dependency", "轨迹链接服务尚未配置可用的 Node.js。")
        try:
            self.call({"action": "init", "javascript": sources["encryption.js"], "wasm": sources["encryption_bg.wasm"]})
        except BaseException:
            self.close()
            raise

    def close(self):
        if getattr(self, "process", None):
            try:
                self.process.stdin.close()
                self.process.wait(timeout=2)
            except (OSError, subprocess.TimeoutExpired):
                self.process.kill()
                self.process.wait(timeout=2)
            self.process.stdout.close()

    def call(self, message):
        try:
            self.process.stdin.write(json.dumps(message, separators=(",", ":")) + "\n")
            self.process.stdin.flush()
            ready, _, _ = select.select([self.process.stdout], [], [], 5)
            if not ready:
                fail("timeout", "两步路轨迹协议处理超时。")
            result = json.loads(self.process.stdout.readline(MAX_RESPONSE_BYTES * 2))
            if result.get("ok") is not True:
                fail("upstream_error", "两步路轨迹协议发生变化，请稍后重试。")
            return result
        except (OSError, ValueError):
            fail("upstream_error", "两步路轨迹协议发生变化，请稍后重试。")

    def decode(self, body: bytes):
        if not body:
            return None
        try:
            return json.loads(body)
        except (ValueError, UnicodeDecodeError):
            return self.call({"action": "decrypt", "body": base64.b64encode(body).decode("ascii")})["data"]


def unwrap(value):
    for _ in range(3):
        if isinstance(value, str):
            try:
                value = json.loads(value)
            except ValueError:
                break
        if not isinstance(value, dict):
            break
        message = str(value.get("message", value.get("msg", "")))
        code = value.get("code")
        if str(code) == "401" or re.search(r"未登录|请.*登[录陆]|登录.*(?:失效|过期)|login\s+required|not\s+logged\s+in", message, re.I):
            fail("authentication_required", "这条轨迹需要登录两步路后访问，请改用轨迹文件导入。")
        if value.get("success") is False or value.get("error") or ("code" in value and code not in [0, "0", 200, "200"]):
            if re.search(r"不存在|删除|not.?found|无权限|私密", message, re.I):
                fail("not_found", "未找到可公开访问的轨迹，可能已删除或取消分享。")
            fail("upstream_error", "两步路暂未返回有效轨迹，请稍后重试。")
        if "data" not in value:
            break
        value = value["data"]
    return value


def finite_number(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        result = float(value)
        return result if math.isfinite(result) else None
    except (ValueError, TypeError):
        return None


def iso_time(value):
    if isinstance(value, str) and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)", value):
        try:
            datetime.fromisoformat(value.replace("Z", "+00:00"))
            return value
        except ValueError:
            return None
    number = finite_number(value)
    if number is None:
        return None
    # This API uses epoch milliseconds; retain the source epoch, without applying
    # the page's local display timezone or correcting apparent eight-hour shifts.
    try:
        return datetime.fromtimestamp(number / 1000, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    except (ValueError, OSError, OverflowError):
        return None


def page_metadata(source: str):
    source = re.sub(r"<!--.*?-->|<script\b[^>]*>.*?</script>", "", source, flags=re.I | re.S)
    title = re.search(r'<[^>]+\bclass=["\'][^"\']*\btrack_name\b[^"\']*["\'][^>]*>(.*?)</[^>]+>', source, re.S | re.I)
    if not title:
        title = re.search(r"<title[^>]*>(.*?)</title>", source, re.S | re.I)
    name = unescape(re.sub(r"<[^>]*>", "", title.group(1))).strip() if title else "两步路轨迹"
    name = re.sub(r"-(?:[^-]+-)?轨迹-两步路$", "", name)[:200] or "两步路轨迹"
    timers = {}
    for content in re.findall(r"<li\b[^>]*>(.*?)</li>", source, re.S | re.I):
        plain = unescape(re.sub(r"<[^>]*>", " ", content))
        for label in ["全程耗时", "休息时间"]:
            match = re.fullmatch(r"\s*(\d{1,4}):(\d\d):(\d\d)\s*" + label + r"\s*", plain)
            if match and int(match[2]) < 60 and int(match[3]) < 60:
                timers.setdefault(label, []).append(int(match[1]) * 3600 + int(match[2]) * 60 + int(match[3]))
    timers = {label: values[0] for label, values in timers.items() if len(values) == 1}
    moving = timers["全程耗时"] - timers["休息时间"] if timers.keys() >= {"全程耗时", "休息时间"} and timers["休息时间"] <= timers["全程耗时"] else None
    operation = re.search(r"\boperationCode\s*=\s*(['\"])([^'\"\r\n]{0,256})\1", source)
    return name, moving, operation.group(2) if operation else ""


def xml_text(value: str):
    return escape("".join(char for char in value if char in "\t\n\r" or 0x20 <= ord(char) <= 0xD7FF or 0xE000 <= ord(char) <= 0xFFFD or 0x10000 <= ord(char) <= 0x10FFFF))


def gpx_document(name: str, segments, markers, moving_time):
    if not isinstance(segments, list) or any(not isinstance(s, list) for s in segments):
        fail("upstream_error", "两步路没有返回有效的轨迹点。")
    count = sum(len(s) for s in segments)
    if count < 2:
        fail("not_found", "这条轨迹没有可用的轨迹点。")
    if count > MAX_POINTS or not isinstance(markers, list) or len(markers) > MAX_MARKERS:
        fail("too_large", "轨迹点数量超出导入限制，请改用轨迹文件。")
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1" creator="TraceBloom">', "<metadata>", "<name>" + xml_text(name) + "</name>"]
    if moving_time is not None:
        lines += ["<extensions><movingTimeSeconds unit=\"s\">" + str(moving_time) + "</movingTimeSeconds></extensions>"]
    lines.append("</metadata>")

    def add_point(tag, item, lat_key, lon_key, elev_key, marker_index=0):
        if not isinstance(item, dict):
            fail("upstream_error", "两步路返回了无效坐标。")
        lat, lon = finite_number(item.get(lat_key)), finite_number(item.get(lon_key))
        if lat is None or lon is None or not -90 <= lat <= 90 or not -180 <= lon <= 180:
            fail("upstream_error", "两步路返回了无效坐标。")
        lines.append("<" + tag + " lat=" + quoteattr(str(lat)) + " lon=" + quoteattr(str(lon)) + ">")
        elevation = finite_number(item.get(elev_key))
        if elevation is not None:
            lines.append("<ele>" + str(elevation) + "</ele>")
        timestamp = iso_time(item.get("createTime", item.get("time", item.get("timestamp"))))
        if timestamp:
            lines.append("<time>" + timestamp + "</time>")
        if tag == "wpt":
            label = str(item.get("name") or item.get("text") or "").strip()[:500] or str(marker_index)
            lines.append("<name>" + xml_text(label) + "</name>")
            # Preserve references as links, without downloading remote photos.
            photo = item.get("commnFileUrl") or item.get("bigUrl") or item.get("centerUrl")
            if isinstance(photo, str) and photo.startswith("https://") and not re.search(r"[\x00-\x20\x7f]", photo):
                lines.append("<link href=" + quoteattr(photo) + "/>")
        lines.append("</" + tag + ">")

    for index, marker in enumerate(markers, 1):
        add_point("wpt", marker, "latitude", "longitude", "elevation", index)
    lines += ["<trk><name>" + xml_text(name) + "</name>"]
    for segment in segments:
        if not segment:
            continue
        lines.append("<trkseg>")
        for point in segment:
            add_point("trkpt", point, "lat", "lng", "elev")
        lines.append("</trkseg>")
    lines += ["</trk>", "</gpx>"]
    document = "\n".join(lines)
    if len(document.encode("utf-8")) > MAX_RESPONSE_BYTES:
        fail("too_large", "轨迹文件超出导入限制。")
    return document, count


def import_track(value):
    _, track_id = validate_track_url(value)
    # Desktop detail pages use a different API ID and omit the share page's
    # source timers. Read the public share view for every supported link form.
    target = "https://2bulu.com/share/share_track.htm?trackId=" + track_id
    transport = Transport()
    runtime = None
    try:
        target, html = transport.page(target)
        _, track_id = validate_track_url(target)
        origin = "https://" + urlsplit(target).netloc
        name, moving_time, operation = page_metadata(html)
        runtime = Runtime(transport, origin)
        query = urlencode({"trackId": track_id, "operationCode": operation})
        payloads = []
        for path in ["/track/get_track_positions_list.htm", "/track/get_track_marker_list_new.htm"]:
            signed = runtime.call({"action": "sign", "query": query})["headers"]
            status, headers, body = transport.request("GET", origin + path + "?" + query, headers={
                "Accept": "application/json, text/plain, */*", "X-Requested-With": "XMLHttpRequest", "Referer": target, **signed,
            })
            if 300 <= status < 400:
                if re.search(r"login|signin", headers.get("location", ""), re.I):
                    fail("authentication_required", "这条轨迹需要登录两步路后访问，请改用轨迹文件导入。")
                fail("upstream_error", "两步路轨迹接口发生跳转，请稍后重试。")
            check_status(status, body)
            if "text/html" in headers.get("content-type", "") or re.match(rb"\s*<(?:!doctype|html)", body, re.I):
                fail("upstream_error", "两步路没有返回有效的轨迹数据。")
            payloads.append(unwrap(runtime.decode(body)))
        positions, markers = payloads
        if not isinstance(positions, dict) or not isinstance(positions.get("trackPositions"), list):
            fail("upstream_error", "两步路没有返回有效的轨迹点。")
        if markers in [None, ""]:
            markers = []
        if isinstance(markers, dict):
            if not markers:
                markers = []
            else:
                markers = next((markers[key] for key in ["trackMarkers", "markerList", "list", "records", "result"] if isinstance(markers.get(key), list)), None)
        document, count = gpx_document(name, positions["trackPositions"], markers, moving_time)
        filename = re.sub(r'[\x00-\x1f\x7f<>:"/\\|?*]', "_", name).strip(" .")[:160] or "两步路轨迹"
        return {"ok": True, "gpx": document, "fileName": filename + ".gpx", "metadata": {
            "pointCount": count, "markerCount": len(markers), "segmentCount": len(positions["trackPositions"]),
            "movingTimeSeconds": moving_time, "requestCount": transport.count,
        }}
    finally:
        if runtime:
            runtime.close()
        transport.close()


def main():
    try:
        line = sys.stdin.readline(8193)
        if len(line.encode("utf-8")) > 8192:
            fail("invalid_url", "输入的轨迹链接过长。")
        try:
            data = json.loads(line)
        except ValueError:
            fail("invalid_url", "请输入有效的两步路轨迹链接。")
        result = import_track(data.get("url") if isinstance(data, dict) else None)
    except ImportFailure as error:
        result = {"ok": False, "code": error.code, "message": error.message}
    except (ValueError, TypeError, UnicodeError):
        result = {"ok": False, "code": "upstream_error", "message": "两步路暂未返回有效轨迹，请稍后重试。"}
    except Exception:
        result = {"ok": False, "code": "upstream_error", "message": "获取两步路轨迹失败，请稍后重试或导入轨迹文件。"}
    print(json.dumps(result, ensure_ascii=False, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
