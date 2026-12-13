import miniapp from '../../../miniprogram/project.config.json';

const wechatOrigin = 'https://servicewechat.com';
const miniappFrame = `${wechatOrigin}/${miniapp.appid}/`;

/** WeChat marks wx.request as cross-site and supplies the app's fixed page-frame Referer. */
export function isRouteFrameClient(request: Request, url: URL): boolean {
    const origin = request.headers.get('origin');
    if ((!origin || origin === url.origin) && request.headers.get('sec-fetch-site') !== 'cross-site') return true;

    const referer = request.headers.get('referer') ?? '';
    return (!origin || origin === wechatOrigin) && referer.startsWith(miniappFrame)
        && /^(?:devtools|\d+)\/page-frame\.html$/.test(referer.slice(miniappFrame.length));
}
