import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, SRGBColorSpace, UnsignedByteType } from 'three';
import { createMiniappCanvas } from './runtime';

/** The canvas node returned by a native selector query, never a DOM canvas. */
export interface MiniappFrameCanvas {
    width: number;
    height: number;
    getContext(type: 'webgl2' | 'webgl' | 'experimental-webgl', options?: WebGLContextAttributes): WebGLRenderingContext | WebGL2RenderingContext | null;
    requestAnimationFrame?(callback: (time: number) => void): number;
    cancelAnimationFrame?(handle: number): void;
    addEventListener?(type: string, listener: EventListenerOrEventListenerObject): void;
    removeEventListener?(type: string, listener: EventListenerOrEventListenerObject): void;
}

/** Three needs DOM-style bookkeeping even when all drawing uses a native node. */
export function createMiniappFrameCanvasFacade(canvas: MiniappFrameCanvas): HTMLCanvasElement {
    const facade = {
        get width() { return canvas.width; },
        set width(value: number) { canvas.width = value; },
        get height() { return canvas.height; },
        set height(value: number) { canvas.height = value; },
        style: {},
        getContext: (type: 'webgl2' | 'webgl' | 'experimental-webgl', options?: WebGLContextAttributes) => canvas.getContext(type, options),
        setAttribute: () => {},
        addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => canvas.addEventListener?.(type, listener),
        removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => canvas.removeEventListener?.(type, listener),
    };
    return facade as unknown as HTMLCanvasElement;
}

/**
 * Native WebGL implementations do not consistently accept offscreen canvases
 * as texImage2D sources. Upload RGBA bytes instead. Flip rows explicitly because
 * UNPACK_FLIP_Y_WEBGL is ignored for ArrayBufferView uploads on some devices.
 */
export function miniappCanvasTexture(source: HTMLCanvasElement, maxSide: number): DataTexture {
    let canvas = source;
    if (Math.max(source.width, source.height) > maxSide) {
        canvas = createMiniappCanvas();
        const scale = maxSide / Math.max(source.width, source.height);
        canvas.width = Math.max(1, Math.round(source.width * scale));
        canvas.height = Math.max(1, Math.round(source.height * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error('FRAME_CANVAS_UNAVAILABLE');
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
    }
    const context = canvas.getContext('2d');
    if (!context) throw new Error('FRAME_CANVAS_UNAVAILABLE');
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const stride = canvas.width * 4;
    const pixels = new Uint8Array(image.data.length);
    for (let y = 0; y < canvas.height; y++) {
        pixels.set(image.data.subarray(y * stride, (y + 1) * stride), (canvas.height - y - 1) * stride);
    }
    const texture = new DataTexture(pixels, canvas.width, canvas.height, RGBAFormat, UnsignedByteType);
    texture.colorSpace = SRGBColorSpace;
    texture.flipY = false;
    // WebGL1 accepts non-power-of-two RGBA textures with clamp/linear sampling.
    // Requesting mipmaps would make Three try to resize a native DataTexture.
    const supportsMipmaps = (canvas.width & canvas.width - 1) === 0 && (canvas.height & canvas.height - 1) === 0;
    texture.magFilter = LinearFilter;
    texture.minFilter = supportsMipmaps ? LinearMipmapLinearFilter : LinearFilter;
    texture.generateMipmaps = supportsMipmaps;
    texture.needsUpdate = true;
    return texture;
}
