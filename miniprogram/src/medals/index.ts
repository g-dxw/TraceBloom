import {
    'route-frame-medal-title' as titleZh,
    'route-frame-medal-examples' as examplesZh,
    'route-frame-medal-chongqing' as chongqingZh,
    'route-frame-medal-chongqing-alt' as chongqingAltZh,
    'route-frame-medal-alpine' as alpineZh,
    'route-frame-medal-alpine-alt' as alpineAltZh,
    'route-frame-medal-unboxing' as unboxingZh,
    'route-frame-medal-unboxing-alt' as unboxingAltZh,
    'route-frame-medal-assembly' as assemblyZh,
    'route-frame-medal-assembly-alt' as assemblyAltZh,
    'route-frame-medal-contact' as contactZh,
    'route-frame-medal-contact-note' as contactNoteZh,
    'route-frame-purchase-contact-alt' as contactAltZh,
} from '../../../src/lib/i18n/locales/zh.json';
import {
    'route-frame-medal-title' as titleEn,
    'route-frame-medal-examples' as examplesEn,
    'route-frame-medal-chongqing' as chongqingEn,
    'route-frame-medal-chongqing-alt' as chongqingAltEn,
    'route-frame-medal-alpine' as alpineEn,
    'route-frame-medal-alpine-alt' as alpineAltEn,
    'route-frame-medal-unboxing' as unboxingEn,
    'route-frame-medal-unboxing-alt' as unboxingAltEn,
    'route-frame-medal-assembly' as assemblyEn,
    'route-frame-medal-assembly-alt' as assemblyAltEn,
    'route-frame-medal-contact' as contactEn,
    'route-frame-medal-contact-note' as contactNoteEn,
    'route-frame-purchase-contact-alt' as contactAltEn,
} from '../../../src/lib/i18n/locales/en.json';

const FRAME_IMAGES = [
    { id: 'chongqing', src: '/medals/images/chongqing.jpg' },
    { id: 'alpine', src: '/medals/images/alpine.jpg' },
    { id: 'unboxing', src: '/medals/images/unboxing.jpg' },
    { id: 'assembly', src: '/medals/images/assembly.jpg' },
] as const;
const QR_SOURCE = '/assets/creator/wechat-contact-qr.png';
type Language = 'zh' | 'en';
type FrameId = typeof FRAME_IMAGES[number]['id'];

const COPY = {
    zh: {
        title: titleZh,
        examples: examplesZh,
        contact: contactZh,
        contactNote: contactNoteZh,
        contactAlt: contactAltZh,
        pressToScan: '长按二维码识别',
        zoom: '查看大图',
        previewError: '图片暂时无法预览',
        frames: {
            chongqing: { label: chongqingZh, description: chongqingAltZh },
            alpine: { label: alpineZh, description: alpineAltZh },
            unboxing: { label: unboxingZh, description: unboxingAltZh },
            assembly: { label: assemblyZh, description: assemblyAltZh },
        },
    },
    en: {
        title: titleEn,
        examples: examplesEn,
        contact: contactEn,
        contactNote: contactNoteEn,
        contactAlt: contactAltEn,
        pressToScan: 'Press and hold the QR code to scan',
        zoom: 'View larger',
        previewError: 'Unable to preview the image',
        frames: {
            chongqing: { label: chongqingEn, description: chongqingAltEn },
            alpine: { label: alpineEn, description: alpineAltEn },
            unboxing: { label: unboxingEn, description: unboxingAltEn },
            assembly: { label: assemblyEn, description: assemblyAltEn },
        },
    },
};

function localize(language: Language) {
    const { frames, ...copy } = COPY[language];
    return {
        copy,
        frames: FRAME_IMAGES.map(image => ({ ...image, ...frames[image.id] })),
    };
}

type GalleryData = ReturnType<typeof localize> & {
    activeIndex: number;
    qrSource: string;
};
type GalleryMethods = {
    onSelectFrame(event: { currentTarget: { dataset: { id?: FrameId } } }): void;
    onPreviewFrame(): void;
    onPreviewContact(): void;
};

function previewImages(sources: string[], index: number, errorTitle: string) {
    const localPaths = sources.map((src) => new Promise<string>((resolve) => {
        wx.getImageInfo({
            src,
            success: ({ path }) => resolve(path || src),
            fail: () => resolve(src),
        });
    }));
    void Promise.all(localPaths).then((urls) => {
        wx.previewImage({
            current: urls[index],
            urls,
            showmenu: true,
            fail: () => wx.showToast({ title: errorTitle, icon: 'none' }),
        });
    });
}

Page<GalleryData, GalleryMethods>({
    data: {
        ...localize('zh'),
        activeIndex: 0,
        qrSource: QR_SOURCE,
    },
    onLoad(query) {
        const localized = localize(query.lang === 'en' ? 'en' : 'zh');
        this.setData(localized);
        wx.setNavigationBarTitle({ title: localized.copy.title });
    },
    onSelectFrame(event) {
        const index = this.data.frames.findIndex(({ id }) => id === event.currentTarget.dataset.id);
        if (index >= 0 && index !== this.data.activeIndex) this.setData({ activeIndex: index });
    },
    onPreviewFrame() {
        previewImages(this.data.frames.map(({ src }) => src), this.data.activeIndex, this.data.copy.previewError);
    },
    onPreviewContact() {
        previewImages([this.data.qrSource], 0, this.data.copy.previewError);
    },
});
