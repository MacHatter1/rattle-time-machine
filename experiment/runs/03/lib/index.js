/* Browser + Node reference engine. Its integer arithmetic mirrors kernels/src/lib.rt.
 * The native binary is independent of this implementation. See test/native.test.js. */
(function install(root, make) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.RattleImage = make();
})(globalThis, function createEngine() {
  'use strict';

  const limits = Object.freeze({ side: 16384, pixels: 24_000_000 });
  const defaults = Object.freeze({
    effect: 'none', strength: 100, brightness: 0, cutoff: 128,
    shadow: '#24143B', highlight: '#FF9760',
  });
  const bayer = [8, 136, 40, 168, 200, 72, 232, 104, 56, 184, 24, 152, 248, 120, 216, 88];
  const luma = (r, g, b) => (77 * r + 150 * g + 29 * b + 128) >>> 8;
  const mix = (a, b, weight) => Math.floor(((255 - weight) * a + weight * b + 127) / 255);
  const adjust = (value, p) => Math.max(0, Math.min(255, value + p.brightness));
  const unchanged = value => value;
  const gradient = (value, p, c) => mix(p.shadow[c], p.highlight[c], value);

  // Append in RI01 wire order. A channel rule maps each adjusted byte
  // independently. A palette rule maps adjusted luma to each RGB component,
  // with an optional index function for patterns in output coordinates.
  const rules = [
    { name: 'none', channel: unchanged },
    { name: 'duotone', palette: gradient },
    { name: 'mono', palette: unchanged },
    { name: 'invert', channel: value => 255 - value },
    { name: 'threshold', palette: (value, p) => value < p.cutoff ? 0 : 255 },
    { name: 'poster', channel: value => (value >> 6) * 85 },
    { name: 'solarize', channel: (value, p) => value < p.cutoff ? value : 255 - value },
    {
      name: 'dither', palette: gradient,
      index: (value, x, y) => value < bayer[(y & 3) * 4 + (x & 3)] ? 0 : 255,
    },
  ];
  const effects = Object.freeze(rules.map(rule => rule.name));

  function paletteIndex(index, value, x, y) {
    return index ? index(value, x, y) : value;
  }

  function integer(value, name, min, max) {
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new RangeError(name + ' must be an integer from ' + min + ' to ' + max);
    }
    return value;
  }

  function fields(record, name, keys) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new TypeError(name + ' must be an object');
    }
    for (const key of Object.keys(record)) {
      if (!keys.includes(key)) throw new TypeError('Unknown ' + name + ' field: ' + key);
    }
  }

  function dimensions(width, height, name) {
    integer(width, name + ' width', 1, limits.side);
    integer(height, name + ' height', 1, limits.side);
    if (width * height > limits.pixels) throw new RangeError(name + ' exceeds 24 megapixels');
  }

  function validate(image) {
    if (!image || typeof image !== 'object') throw new TypeError('Expected an RGBA image');
    const { width, height, data } = image;
    dimensions(width, height, 'Source');
    if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray)) {
      throw new TypeError('Expected Uint8Array or Uint8ClampedArray RGBA data');
    }
    if (data.length !== width * height * 4) throw new RangeError('Wrong byte count for RGBA dimensions');
  }

  function rgb(value) {
    if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) {
      throw new TypeError('Colors must use six-digit #RRGGBB notation');
    }
    const n = Number.parseInt(value.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
  }

  // All backends use exactly this validation and rounding at the API boundary.
  function plan(image, options = {}) {
    validate(image);
    fields(options, 'option', [...Object.keys(defaults), 'crop', 'size']);
    const opts = { ...defaults, ...options };
    const mode = effects.indexOf(opts.effect);
    if (mode < 0) throw new RangeError('Unknown effect. Expected ' + effects.join(', '));
    integer(opts.strength, 'Strength', 0, 100);
    const weight = Math.round(opts.strength * 255 / 100);
    const brightness = integer(opts.brightness, 'Brightness', -255, 255);
    const cutoff = integer(opts.cutoff, 'Cutoff', 0, 255);
    const shadow = rgb(opts.shadow);
    const highlight = rgb(opts.highlight);

    const crop = opts.crop === undefined
      ? { left: 0, top: 0, width: image.width, height: image.height }
      : { ...opts.crop };
    if (opts.crop !== undefined) fields(opts.crop, 'crop', ['left', 'top', 'width', 'height']);
    integer(crop.left, 'Crop left', 0, image.width - 1);
    integer(crop.top, 'Crop top', 0, image.height - 1);
    integer(crop.width, 'Crop width', 1, image.width - crop.left);
    integer(crop.height, 'Crop height', 1, image.height - crop.top);
    let { width, height } = crop;
    if (opts.size !== undefined) {
      fields(opts.size, 'size', ['width', 'height']);
      const size = opts.size;
      if (size.width === undefined && size.height === undefined) {
        throw new TypeError('Size requires a width or height');
      }
      if (size.width !== undefined) integer(size.width, 'Output width', 1, limits.side);
      if (size.height !== undefined) integer(size.height, 'Output height', 1, limits.side);
      width = size.width ?? Math.max(1, Math.round(crop.width * size.height / crop.height));
      height = size.height ?? Math.max(1, Math.round(crop.height * size.width / crop.width));
    }
    dimensions(width, height, 'Output');
    return { mode, weight, brightness, cutoff, shadow, highlight, crop, width, height };
  }

  const project = (i, span, size) => Math.floor(i * span / size);
  const sourceX = (p, x) => p.crop.left + project(x, p.crop.width, p.width);
  const sourceY = (p, y) => p.crop.top + project(y, p.crop.height, p.height);

  function byteTable(map) {
    const table = new Uint8Array(256);
    for (let i = 0; i < 256; i++) table[i] = map(i);
    return table;
  }

  // Select a row writer once per transform. Both offsets are in RGBA bytes.
  function prepareRow(source, data, p) {
    const { width, height, weight, crop } = p;
    const { channel, palette, index } = rules[p.mode];
    const identity = weight === 0 || (channel === unchanged && p.brightness === 0);
    if (identity && width === crop.width && height === crop.height) {
      return function copy(row, j) {
        const start = row + 4 * crop.left;
        data.set(source.subarray(start, start + width * 4), j);
      };
    }

    const column = new Uint32Array(width);
    for (let x = 0; x < width; x++) column[x] = 4 * sourceX(p, x);

    if (channel) {
      // Fold brightness, effect and blend into one lookup per channel.
      const map = byteTable(i => mix(i, channel(adjust(i, p), p), weight));
      return function point(row, j) {
        for (let x = 0; x < width; x++) {
          const i = row + column[x];
          data[j++] = map[source[i]];
          data[j++] = map[source[i + 1]];
          data[j++] = map[source[i + 2]];
          data[j++] = source[i + 3];
        }
      };
    }

    const brightness = byteTable(i => adjust(i, p));
    // One lookup returns all three palette bytes in 0xRRGGBB order.
    const colors = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      colors[i] = (palette(i, p, 0) << 16) | (palette(i, p, 1) << 8) | palette(i, p, 2);
    }
    return function color(row, j, y) {
      for (let x = 0; x < width; x++) {
        const i = row + column[x];
        const r = source[i], g = source[i + 1], b = source[i + 2];
        const value = luma(brightness[r], brightness[g], brightness[b]);
        const packed = colors[paletteIndex(index, value, x, y)];
        const red = packed >> 16, green = (packed >> 8) & 255, blue = packed & 255;
        data[j++] = weight === 255 ? red : mix(r, red, weight);
        data[j++] = weight === 255 ? green : mix(g, green, weight);
        data[j++] = weight === 255 ? blue : mix(b, blue, weight);
        data[j++] = source[i + 3];
      }
    };
  }

  function renderer(image, p) {
    const { width, height } = p;
    const data = new Uint8ClampedArray(4 * width * height);
    const writeRow = prepareRow(image.data, data, p);
    function rows(start, end) {
      for (let y = start; y < end; y++) {
        writeRow(sourceY(p, y) * image.width * 4, y * width * 4, y);
      }
    }
    return { rows, result: { width, height, data } };
  }

  function transform(image, options) {
    const params = plan(image, options);
    const { rows, result } = renderer(image, params);
    rows(0, params.height);
    return result;
  }

  // Yield between large strips so an interactive caller can cancel or repaint.
  async function transformAsync(image, options, signal) {
    signal?.throwIfAborted();
    const params = plan(image, options);
    const { rows, result } = renderer(image, params);
    const strip = Math.max(1, Math.floor(500000 / params.width));
    for (let y = 0; y < params.height; y += strip) {
      if (y) await new Promise(resolve => setTimeout(resolve, 0));
      signal?.throwIfAborted();
      rows(y, Math.min(y + strip, params.height));
    }
    return result;
  }

  // Explain a single output pixel without allocating the output frame. Keep
  // this scalar path straightforward and check it against the batch renderer.
  function trace(image, options, x, y) {
    const p = plan(image, options);
    integer(x, 'Pixel x', 0, p.width - 1);
    integer(y, 'Pixel y', 0, p.height - 1);
    const sx = sourceX(p, x);
    const sy = sourceY(p, y);
    const i = 4 * (sy * image.width + sx);
    const input = Array.from(image.data.subarray(i, i + 4));
    const adjusted = input.slice(0, 3).map(c => adjust(c, p));
    const value = luma(...adjusted);
    const { channel, palette, index } = rules[p.mode];
    const k = paletteIndex(index, value, x, y);
    const target = channel
      ? adjusted.map(c => channel(c, p))
      : adjusted.map((_, c) => palette(k, p, c));
    const output = target.map((color, n) => mix(input[n], color, p.weight));
    output.push(input[3]);
    return { x, y, sourceX: sx, sourceY: sy, input, adjusted, luma: value, target, weight: p.weight, output };
  }

  function histogram(image) {
    validate(image);
    const bins = new Uint32Array(256);
    const data = image.data;
    for (let i = 0; i < data.length; i += 4) {
      bins[luma(data[i], data[i + 1], data[i + 2])]++;
    }
    return bins;
  }

  return Object.freeze({ limits, effects, defaults, plan, transform, transformAsync, trace, histogram });
});
