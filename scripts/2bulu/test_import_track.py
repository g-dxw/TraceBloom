"""Offline coverage for import boundaries and preserving source track facts."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

ROOT = Path(__file__).parent
SPEC = importlib.util.spec_from_file_location("bulu_import", ROOT / "import_track.py")
bulu = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bulu)
NS = {"g": "http://www.topografix.com/GPX/1/1"}
VALID = "https://2bulu.com/share/share_track.htm?trackId=fM2ewj%2FKSzDp%2FR2KBg5Tzw%3D%3D"


class Boundaries(unittest.TestCase):
    def test_rejects_external_or_ambiguous_url_before_network(self):
        for url in ["https://evil.example/share/share_track.htm?trackId=1",
                    "https://2bulu.com.evil.example/track/track_detail.htm?trackId=1",
                    "https://2bulu.com@evil.example/track/track_detail.htm?trackId=1",
                    "https://user:pass@2bulu.com/track/track_detail.htm?trackId=1",
                    "https://2bulu.com:444/track/track_detail.htm?trackId=1",
                    "http://2bulu.com/track/track_detail.htm?trackId=1",
                    "https://2bulu.com/js/common/encryption.js?trackId=1",
                    "https://2bulu.com/track/track_detail.htm?trackId=1\\@evil",
                    "https://2bulu.com/track/track_detail.htm?trackId=\n1",
                    "https://2bulu.com/track/track_detail.htm?trackId=%0A1",
                    "https://2bulu.com/track/track_detail.htm"]:
            with self.subTest(url=url), patch.object(bulu, "Transport") as network:
                with self.assertRaises(bulu.ImportFailure) as error:
                    bulu.import_track(url)
                self.assertEqual(error.exception.code, "invalid_url")
                network.assert_not_called()

    def test_encrypted_id_encoding_and_path_links(self):
        _, track_id = bulu.validate_track_url(VALID)
        self.assertEqual(track_id, "fM2ewj%2FKSzDp%2FR2KBg5Tzw%3D%3D")
        _, path_id = bulu.validate_track_url("https://www.2bulu.com/track/t-123456.htm")
        self.assertEqual(path_id, "123456")
        _, alternate_id = bulu.validate_track_url("https://2bulu.com/share/share_track.htm?trackIdStr=Ab%252Fc%253D")
        self.assertEqual(alternate_id, "Ab%2Fc%3D")

    def test_desktop_and_path_links_import_the_same_public_share_track(self):
        class FakeTransport:
            count = 0
            def page(self, url):
                self.url = url
                return url, '<li class="track_name">Public track</li><li>06:57:15 全程耗时</li><li>00:02:59 休息时间</li>'
            def request(self, method, url, **options):
                self.count += 1
                if bulu.urlsplit(url).path.endswith('get_track_positions_list.htm'):
                    data = {"trackPositions": [[{"lat": 28.95, "lng": 106.08, "elev": 503.79}, {"lat": 28.96, "lng": 106.09}]]}
                else:
                    data = []
                return 200, {}, json.dumps(data).encode()
            def close(self): pass
        class FakeRuntime:
            def __init__(self, transport, origin): self.origin = origin
            def call(self, message): return {"headers": {}}
            def decode(self, body): return json.loads(body)
            def close(self): pass
        links = [VALID,
                 'https://www.2bulu.com/track/track_detail.htm?trackId=fM2ewj/KSzDp/R2KBg5Tzw==',
                 'https://www.2bulu.com/track/t-fM2ewj%252FKSzDp%252FR2KBg5Tzw%253D%253D.htm',
                 'https://2bulu.com/track/track_detail_app.htm?trackIdStr=fM2ewj%252FKSzDp%252FR2KBg5Tzw%253D%253D']
        documents = []
        for link in links:
            with self.subTest(link=link):
                transport = FakeTransport()
                with patch.object(bulu, 'Transport', return_value=transport), patch.object(bulu, 'Runtime', FakeRuntime):
                    result = bulu.import_track(link)
                self.assertEqual(transport.url, VALID)
                self.assertEqual(result['fileName'], 'Public track.gpx')
                self.assertEqual(result['metadata']['pointCount'], 2)
                self.assertEqual(result['metadata']['movingTimeSeconds'], 24856)
                documents.append(result['gpx'])
        self.assertTrue(all(document == documents[0] for document in documents))

    def test_external_redirect_is_rejected_without_following(self):
        transport = bulu.Transport()
        try:
            with patch.object(transport, "request", return_value=(302, {"location": "http://169.254.169.254/latest/meta-data"}, b"")) as network:
                with self.assertRaises(bulu.ImportFailure) as error:
                    transport.page(VALID)
                self.assertEqual(error.exception.code, "invalid_url")
                self.assertEqual(network.call_count, 1)
        finally:
            transport.close()

    def test_business_page_captcha_sdk_is_not_a_challenge(self):
        page = b'''<!doctype html><html><head>
          <title>GPS navigation track - 2bulu</title>
          <script type="text/javascript" src="https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js"></script>
          <style>#aliyunCaptcha-window-popup {display:none}</style>
          <script>window.aliyunCaptcha = null; initAliyunCaptcha({sceneId:'login'});</script>
        </head><body><li class="track_name">Public track</li></body></html>'''
        self.assertFalse(bulu.is_challenge(200, page))
        transport = bulu.Transport()
        try:
            with patch.object(transport, "request", side_effect=[
                (468, {}, b'SafeLineChallenge("client", {level: "1"})'),
                (303, {"location": "https://www.2bulu.com/track/t-abc.htm"}, b""),
                (200, {"content-type": "text/html;charset=utf-8"}, page),
            ]) as request, patch.object(transport, "solve_challenge") as solver:
                target, html = transport.page("https://www.2bulu.com/track/track_detail.htm?trackId=abc")
                self.assertEqual(target, "https://www.2bulu.com/track/t-abc.htm")
                self.assertIn("Public track", html)
                self.assertEqual(request.call_count, 3)
                solver.assert_called_once()
        finally:
            transport.close()

    def test_challenge_detection_requires_an_actual_invocation(self):
        self.assertTrue(bulu.is_challenge(468, b""))
        self.assertTrue(bulu.is_challenge(200, b'''<html><head><title id="slg-title"></title></head><body>
          <script>function install(url) {SafeLineChallenge("client-id", {host:"challenge.rivers.chaitin.cn",level:"1"});}</script>
        </body></html>'''))
        self.assertTrue(bulu.is_challenge(200, '<title>安全验证</title><script src="https://o.alicdn.com/aliyunCaptcha.js"></script>'.encode()))
        self.assertFalse(bulu.is_challenge(200, b'''<script src="https://example.invalid/SafeLineChallenge.js"></script>
          <!-- <script>SafeLineChallenge("comment", {});</script> -->
          <script>
          // SafeLineChallenge("comment", {});
          /* SafeLineChallenge("comment", {}); */
          const help = "SafeLineChallenge('explanation', {})";
          function SafeLineChallenge(client) {return client;}
          </script>'''))

    def test_verify_requires_explicit_success_and_keeps_host_cookie_scope(self):
        for verification in [{"verified": False, "jwt": "token"}, {"jwt": "token"},
                             {"verified": True}, {"verified": True, "jwt": "token"}]:
            transport = bulu.Transport()
            try:
                with patch.object(transport, "json_request", side_effect=[
                    {"data": {"issue_id": "test-issue", "data": [1, 2, 3]}},
                    {"data": verification},
                ]):
                    if verification.get("verified") is True and verification.get("jwt"):
                        transport.solve_challenge("https://www.2bulu.com", b'SafeLineChallenge("client", {level: "1"})')
                        self.assertEqual({cookie.name for cookie in transport.session.cookies}, {"sl-challenge-jwt", "sl-challenge-server"})
                        self.assertTrue(all(cookie.domain == "www.2bulu.com" and cookie.path == "/" and cookie.secure for cookie in transport.session.cookies))
                    else:
                        with self.assertRaises(bulu.ImportFailure) as error:
                            transport.solve_challenge("https://www.2bulu.com", b'SafeLineChallenge("client", {level: "1"})')
                        self.assertEqual(error.exception.code, "challenge_required")
                        self.assertEqual(len(transport.session.cookies), 0)
            finally:
                transport.close()

    def test_login_redirect_is_distinct(self):
        transport = bulu.Transport()
        try:
            with patch.object(transport, "request", return_value=(302, {"location": "/user/login.htm"}, b"")):
                with self.assertRaises(bulu.ImportFailure) as error:
                    transport.page(VALID)
                self.assertEqual(error.exception.code, "authentication_required")
        finally:
            transport.close()

    def test_unsupported_challenge_has_no_submission(self):
        transport = bulu.Transport()
        try:
            with patch.object(transport, "json_request") as network:
                with self.assertRaises(bulu.ImportFailure) as error:
                    transport.solve_challenge("https://2bulu.com", b'SafeLineChallenge("client", {level: "3"})')
                self.assertEqual(error.exception.code, "challenge_required")
                network.assert_not_called()
        finally:
            transport.close()

    def test_failed_challenge_does_not_retry_forever(self):
        transport = bulu.Transport()
        try:
            with patch.object(transport, "request", return_value=(468, {}, b'SafeLineChallenge("client", {level: "1"})')) as network, patch.object(transport, "solve_challenge") as solver:
                with self.assertRaises(bulu.ImportFailure) as error:
                    transport.page(VALID)
                self.assertEqual(error.exception.code, "challenge_required")
                self.assertEqual(network.call_count, 2)
                solver.assert_called_once()
        finally:
            transport.close()

    def test_runtime_cannot_read_server_environment_files_or_spawn(self):
        script = b"""const p = TextEncoder.constructor('return process')();
        const wasm_bindgen = {initSync(){}, sign_v1(){
          const answers = [p.env.TRACEBLOOM_TEST_SECRET || 'clean'];
          try {p.getBuiltinModule('fs').readFileSync('/etc/passwd'); answers.push('read');} catch {answers.push('blocked');}
          try {p.getBuiltinModule('child_process').spawnSync('/usr/bin/true'); answers.push('spawn');} catch {answers.push('blocked');}
          return {signature:answers.join('|'),cnonce:'c',timestamp:1};
        }};"""
        class FakeTransport:
            def request(self, method, url, **options):
                return 200, {}, b'\x00asm' if url.endswith('.wasm') else script
        with patch.dict(os.environ, {'TRACEBLOOM_TEST_SECRET': 'must-not-leak', 'NODE_OPTIONS': '--inspect=0'}):
            runtime = bulu.Runtime(FakeTransport(), 'https://2bulu.com')
            try:
                result = runtime.call({'action': 'sign', 'query': ''})
                self.assertEqual(result['headers']['x-web-signature'], 'clean|blocked|blocked')
            finally:
                runtime.close()

    def test_configured_proxy_takes_precedence_over_environment_proxy(self):
        class Response:
            status_code = 200
            headers = {}
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def iter_content(self, size): return iter([b'ok'])
        with patch.dict(os.environ, {'TRACEBLOOM_2BULU_PROXY': 'http://configured.example:8080', 'HTTPS_PROXY': 'http://inherited.example:8080'}):
            transport = bulu.Transport()
            try:
                with patch.object(transport.session, 'request', return_value=Response()) as request:
                    transport.request('GET', VALID)
                    supplied = request.call_args.kwargs['proxies']
                    merged = transport.session.merge_environment_settings(VALID, supplied, False, None, None)
                    self.assertEqual(merged['proxies']['https'], 'http://configured.example:8080')
            finally:
                transport.close()

    def test_dependency_missing_is_machine_readable(self):
        result = subprocess.run([sys.executable, "-S", str(ROOT / "import_track.py")],
                                input=json.dumps({"url": VALID}) + "\n", text=True,
                                capture_output=True, timeout=5, check=True)
        self.assertEqual(json.loads(result.stdout)["code"], "missing_dependency")
        self.assertEqual(result.stderr, "")


class SourceFacts(unittest.TestCase):
    def test_gpx_preserves_segments_coordinates_elevation_and_epoch(self):
        source = [[{"lat": 28.9547537, "lng": 106.0820746, "elev": 503.79, "createTime": 1795888876000}],
                  [{"lat": 28.9548123, "lng": 106.0821234, "elev": None, "createTime": 1795888885123}]]
        markers = [{"latitude": 28.9547537, "longitude": 106.0820746, "elevation": 504,
                    "createTime": 1795917676909, "text": "桥 & <溪>\x01", "bigUrl": "https://down-files.2bulu.com/p?a=1&b=2"}]
        text, count = bulu.gpx_document("路线 & <山>\x00", source, markers, 24856)
        document = ET.fromstring(text)
        self.assertEqual(count, 2)
        self.assertEqual(len(document.findall(".//g:trkseg", NS)), 2)
        points = document.findall(".//g:trkpt", NS)
        self.assertEqual(float(points[0].attrib["lat"]), source[0][0]["lat"])
        self.assertEqual(float(points[0].attrib["lon"]), source[0][0]["lng"])
        self.assertEqual(points[0].find("g:ele", NS).text, "503.79")
        self.assertIsNone(points[1].find("g:ele", NS))
        self.assertEqual(points[0].find("g:time", NS).text, "2026-11-28T18:01:16.000Z")
        self.assertEqual(points[1].find("g:time", NS).text, "2026-11-28T18:01:25.123Z")
        self.assertEqual(document.find("g:metadata/g:extensions/g:movingTimeSeconds", NS).text, "24856")
        self.assertEqual(document.find("g:wpt/g:link", NS).attrib["href"], markers[0]["bigUrl"])
        self.assertEqual(document.find("g:wpt/g:name", NS).text, "桥 & <溪>")

    def test_source_timers_require_unambiguous_elapsed_and_pause(self):
        name, moving, _ = bulu.page_metadata('<li class="track_name">江津 &amp; 岩寨</li><li><span>06:57:15</span><br>全程耗时</li><li><span>00:02:59</span><br>休息时间</li>')
        self.assertEqual(name, "江津 & 岩寨")
        self.assertEqual(moving, 24856)
        for html in ['<li>06:57:15 全程耗时</li>', '<li>00:03:00 全程耗时</li><li>00:04:00 休息时间</li>',
                     '<li>00:63:00 全程耗时</li><li>00:04:00 休息时间</li>',
                     '<li>06:57:15 全程耗时</li><li>06:57:16 全程耗时</li><li>00:04:00 休息时间</li>']:
            self.assertIsNone(bulu.page_metadata(html)[1])

    def test_missing_timer_does_not_fabricate_exercise_duration(self):
        text, _ = bulu.gpx_document("Route", [[{"lat": 1, "lng": 2}, {"lat": 1.1, "lng": 2.1}]], [], None)
        self.assertNotIn("movingTime", text)
        self.assertNotIn("<time>", text)
        self.assertNotIn("<ele>", text)

    def test_invalid_coordinate_cannot_silently_drop_or_join_track(self):
        with self.assertRaises(bulu.ImportFailure):
            bulu.gpx_document("Route", [[{"lat": 1, "lng": 2}, {"lat": 91, "lng": 2}]], [], None)
        with self.assertRaises(bulu.ImportFailure):
            bulu.gpx_document("Route", [[{"lat": 1, "lng": 2}] * 50001], [], None)

    def test_business_errors_and_empty_markers_are_distinct(self):
        for value in [{"code": 401}, {"code": 200, "data": {"message": "请先登录"}}]:
            with self.assertRaises(bulu.ImportFailure) as error:
                bulu.unwrap(value)
            self.assertEqual(error.exception.code, "authentication_required")
        self.assertEqual(bulu.unwrap({"code": 0, "data": []}), [])
        with self.assertRaises(bulu.ImportFailure) as error:
            bulu.unwrap({"code": 500, "message": "轨迹已删除"})
        self.assertEqual(error.exception.code, "not_found")


if __name__ == "__main__":
    unittest.main()
