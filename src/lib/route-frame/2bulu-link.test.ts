import { describe, expect, it } from 'vitest';
import { parse2buluTrackLink } from './2bulu-link';

describe('2bulu public track links', () => {
    it('extracts links from copied share text and removes unrelated query parameters', () => {
        expect(parse2buluTrackLink('分享一条轨迹：江津环线 https://www.2bulu.com/track/track_detail.htm?trackId=37073726&utm_source=app，快来看看'))
            .toBe('https://www.2bulu.com/track/track_detail.htm?trackId=37073726');
        expect(parse2buluTrackLink('(http://2bulu.com/share/share_track.htm?trackId=abc%2F123%3D%3D#track)'))
            .toBe('https://2bulu.com/share/share_track.htm?trackId=abc%2F123%3D%3D');
        expect(parse2buluTrackLink('https://example.org/ https://2bulu.com/track/track_detail_app.htm?trackIdStr=x%2By%3D'))
            .toBe('https://2bulu.com/track/track_detail_app.htm?trackIdStr=x%2By%3D');
        expect(parse2buluTrackLink('https://www.2bulu.com/share/share_track.htm?trackId=HlH%2F+ivx7aPp%2FR2KBg5Tzw%3D%3D'))
            .toBe('https://www.2bulu.com/share/share_track.htm?trackId=HlH%2F%2Bivx7aPp%2FR2KBg5Tzw%3D%3D');
        expect(parse2buluTrackLink('https://2bulu.com/track/t-123456.htm?utm_source=app')).toBe('https://2bulu.com/track/t-123456.htm');
    });

    it('rejects unsupported hosts, credentials, ports, paths and missing or ambiguous track ids', () => {
        for (const input of [
            '', 'not a link', 'https://2bulu.com/',
            'https://2bulu.com.evil.test/track/track_detail.htm?trackId=12',
            'https://2bulu.com@evil.test/track/track_detail.htm?trackId=12',
            'https://user:secret@2bulu.com/track/track_detail.htm?trackId=12',
            'https://2bulu.com:8080/track/track_detail.htm?trackId=12',
            'https://127.0.0.1/track/track_detail.htm?trackId=12',
            'https://2bulu.com/api?trackId=12',
            'https://2bulu.com/track/track_detail.htm?id=12',
            'https://2bulu.com/track/track_detail.htm?trackId=',
            'https://2bulu.com/track/track_detail.htm?trackId=1&trackId=2',
            'https://2bulu.com/track/track_detail.htm?trackId=%00x',
            'https://2bulu.com/track/track_detail.htm?trackId=bad%stuff',
            `https://2bulu.com/track/track_detail.htm?trackId=${'x'.repeat(513)}`,
            `${'a'.repeat(8_192)} https://2bulu.com/track/t-12.htm`,
        ]) expect(parse2buluTrackLink(input), input).toBeNull();
    });
});
