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

  const luma = (r, g, b) => (77 * r + 150 * g + 29 * b + 128) >>> 8;
  const mix = (a, b, weight) => Math.floor(((255 - weight) * a + weight * b + 127) / 255);
  const identity = value => value;
  const gradient = (value, c, p) => mix(p.shadow[c], p.highlight[c], value);
  const adjust = (value, p) => Math.max(0, Math.min(255, value + p.brightness));

  // A channel rule maps each adjusted byte independently. A luma rule maps
  // one palette index to RGB, optionally selecting the index by output position.
  const byChannel = (name, channel) => ({ name, channel });
  const byLuma = (name, color, index = identity) => ({ name, color, index });

  // Ordered by RI01 wire identifier. Append new modes here.
  const rules = [
    byChannel('none', identity),
    byLuma('duotone', gradient),
    byLuma('mono', identity),
    byChannel('invert', v => 255 - v),
    byLuma('threshold', (v, c, p) => v < p.cutoff ? 0 : 255),
    byChannel('poster', v => (v >> 6) * 85),
    byChannel('solarize', (v, p) => v < p.cutoff ? v : 255 - v),
    byLuma('dither', gradient, (v, x, y) => v < bayer[(y & 3) * 4 + (x & 3)] ? 0 : 255),
  ];
  const effects = Object.freeze(rules.map(rule => rule.name));

  // Nearest sampling at the left/top edge of each output pixel.
  const sourceX = (p, x) => p.crop.left + Math.floor(x * p.crop.width / p.width);
  const sourceY = (p, y) => p.crop.top + Math.floor(y * p.crop.height / p.height);

  function table(fn) {
    const map = new Uint8Array(256);
    for (let i = 0; i < map.length; i++) map[i] = fn(i);
    return map;
  }

  // Compile scalar rules once per transform. Select a specialized row loop so
  // that independent channels need only one lookup each, including blending.
  function rowWriter(rule, p, source, data, column) {
    const { width, weight } = p;
    if (rule.channel) {
      const map = table(i => mix(i, rule.channel(adjust(i, p), p), weight));
      return function writeChannels(row, j) {
        for (let x = 0; x < width; x++) {
          const i = row + column[x];
          data[j++] = map[source[i]];
          data[j++] = map[source[i + 1]];
          data[j++] = map[source[i + 2]];
          data[j++] = source[i + 3];
        }
      };
    }

    const brightness = table(i => adjust(i, p));
    const [red, green, blue] = [0, 1, 2].map(c => table(i => rule.color(i, c, p)));
    const index = rule.index;
    return function writeLuma(row, j, y) {
      for (let x = 0; x < width; x++) {
        const i = row + column[x];
        const r = source[i], g = source[i + 1], b = source[i + 2];
        const value = luma(brightness[r], brightness[g], brightness[b]);
        const k = index === identity ? value : index(value, x, y);
        data[j++] = weight === 255 ? red[k] : mix(r, red[k], weight);
        data[j++] = weight === 255 ? green[k] : mix(g, green[k], weight);
        data[j++] = weight === 255 ? blue[k] : mix(b, blue[k], weight);
        data[j++] = source[i + 3];
      }
    };
  }

  function renderer(image, p) {
    const { width, height, crop } = p;
    const rule = rules[p.mode];
    const source = image.data;
    const data = new Uint8ClampedArray(4 * width * height);
    const result = { width, height, data };

    const unchanged = p.weight === 0 || (rule.channel === identity && p.brightness === 0);
    if (unchanged && width === crop.width && height === crop.height) {
      function copy(start, end) {
        for (let y = start; y < end; y++) {
          const i = 4 * ((crop.top + y) * image.width + crop.left);
          data.set(source.subarray(i, i + width * 4), y * width * 4);
        }
      }
      return { rows: copy, result };
    }

    const column = new Uint32Array(width);
    for (let x = 0; x < width; x++) column[x] = 4 * sourceX(p, x);
    const write = rowWriter(rule, p, source, data, column);
    function rows(start, end) {
      for (let y = start; y < end; y++) {
        write(4 * sourceY(p, y) * image.width, 4 * y * width, y);
      }
    }
    return { rows, result };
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

  // Evaluate the same rules directly without building tables or an output frame.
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
    const rule = rules[p.mode];
    let target;
    if (rule.channel) {
      target = adjusted.map(v => rule.channel(v, p));
    } else {
      const k = rule.index(value, x, y);
      target = adjusted.map((_, c) => rule.color(k, c, p));
    }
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
