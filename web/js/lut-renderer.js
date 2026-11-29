/*
 * WebGL real-time 3D LUT renderer.
 * The LUT is stored as a 2D-packed atlas: width = N (blue across x),
 * height = N*N (y = r*N + g), so it loads without any format loss on every
 * browser that can run WebGL 1. Sampling is manual trilinear with NEAREST
 * fetches, which keeps adjacent slices from bleeding into each other.
 *
 * Performance notes:
 *  - The source texture is uploaded only when the frame is new. Still images
 *    upload once (when the element changes); video and camera upload per frame.
 *  - The drawing buffer is capped per source (camera 1440px, stills 1600px on
 *    the long side) so mobile GPUs never paint a 4K canvas.
 *  - Stills are exported at full resolution through a one-shot renderer, with
 *    the source pre-scaled to the GPU's MAX_TEXTURE_SIZE (capped at 4096).
 */
(function (global) {
  'use strict';

  var VERT = [
    'attribute vec2 aPos;',
    'varying vec2 vUv;',
    'void main() {',
    '  vUv = aPos * 0.5 + 0.5;',
    '  gl_Position = vec4(aPos, 0.0, 1.0);',
    '}'
  ].join('\n');

  var FRAG = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uTex;',
    'uniform sampler2D uLut;',
    'uniform float uLutSize;',
    'uniform float uIntensity;',
    'uniform float uBypass;',
    'uniform vec2 uCrop;',
    'uniform float uMirror;',

    'vec3 lutFetch(float r, float g, float b) {',
    '  float n = uLutSize;',
    '  float x = (b + 0.5) / n;',
    '  float y = (r * n + g + 0.5) / (n * n);',
    '  return texture2D(uLut, vec2(x, y)).rgb;',
    '}',

    'vec3 lutSample(vec3 c) {',
    '  float n = uLutSize - 1.0;',
    '  vec3 p = clamp(c, 0.0, 1.0) * n;',
    '  vec3 i0 = floor(p);',
    '  vec3 f = p - i0;',
    '  float r0 = i0.x, g0 = i0.y, b0 = i0.z;',
    '  float r1 = min(r0 + 1.0, n);',
    '  float g1 = min(g0 + 1.0, n);',
    '  float b1 = min(b0 + 1.0, n);',
    '  vec3 c000 = lutFetch(r0, g0, b0);',
    '  vec3 c001 = lutFetch(r0, g0, b1);',
    '  vec3 c010 = lutFetch(r0, g1, b0);',
    '  vec3 c011 = lutFetch(r0, g1, b1);',
    '  vec3 c100 = lutFetch(r1, g0, b0);',
    '  vec3 c101 = lutFetch(r1, g0, b1);',
    '  vec3 c110 = lutFetch(r1, g1, b0);',
    '  vec3 c111 = lutFetch(r1, g1, b1);',
    '  vec3 c00 = mix(c000, c100, f.x);',
    '  vec3 c01 = mix(c001, c101, f.x);',
    '  vec3 c10 = mix(c010, c110, f.x);',
    '  vec3 c11 = mix(c011, c111, f.x);',
    '  vec3 c0 = mix(c00, c10, f.y);',
    '  vec3 c1 = mix(c01, c11, f.y);',
    '  return mix(c0, c1, f.z);',
    '}',

    'void main() {',
    '  vec2 uv = (vUv - 0.5) * uCrop + 0.5;',
    '  if (uMirror > 0.5) { uv.x = 1.0 - uv.x; }',
    '  vec3 src = texture2D(uTex, uv).rgb;',
    '  vec3 graded = lutSample(src);',
    '  vec3 outColor = mix(src, graded, uIntensity);',
    '  if (uBypass > 0.5) { outColor = src; }',
    '  gl_FragColor = vec4(outColor, 1.0);',
    '}'
  ].join('\n');

  var GPU_DPR_CAP = 2;

  function compile(gl, type, source) {
    var shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      var log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error('shader compile failed: ' + log);
    }
    return shader;
  }

  function LutRenderer(canvas, options) {
    this.canvas = canvas;
    this.preserveDrawingBuffer = !!(options && options.preserveDrawingBuffer);
    this.gl = null;
    this.program = null;
    this.uniforms = {};
    this.sourceTexture = null;
    this.uploadedSource = null;
    this.lutTextures = {};
    this.activeLut = null;
    this.lutSize = 33;
    this.intensity = 1;
    this.bypass = false;
    this.mirror = false;
    this.sourceSize = { width: 0, height: 0 };
    this.init();
  }

  LutRenderer.prototype.init = function () {
    var opts = { alpha: false, antialias: false, depth: false, stencil: false,
                 premultipliedAlpha: false, preserveDrawingBuffer: this.preserveDrawingBuffer,
                 powerPreference: 'high-performance', desynchronized: true };
    var gl = this.canvas.getContext('webgl', opts) || this.canvas.getContext('experimental-webgl', opts);
    if (!gl) {
      throw new Error('WebGL is not available');
    }
    this.gl = gl;

    var program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error('program link failed: ' + gl.getProgramInfoLog(program));
    }
    this.program = program;
    gl.useProgram(program);

    var buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    ['uTex', 'uLut', 'uLutSize', 'uIntensity', 'uBypass', 'uCrop', 'uMirror'].forEach(function (name) {
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }, this);
    gl.uniform1i(this.uniforms.uTex, 0);
    gl.uniform1i(this.uniforms.uLut, 1);

    this.sourceTexture = this.createTexture(gl.LINEAR);
    gl.uniform1f(this.uniforms.uIntensity, 1);
    gl.uniform1f(this.uniforms.uBypass, 0);
    gl.uniform2f(this.uniforms.uCrop, 1, 1);
    gl.uniform1f(this.uniforms.uMirror, 0);
    gl.uniform1f(this.uniforms.uLutSize, this.lutSize);
  };

  LutRenderer.prototype.createTexture = function (filter) {
    var gl = this.gl;
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    return tex;
  };

  /** Upload a 2D-packed LUT atlas (HTMLImageElement or canvas) under an id. */
  LutRenderer.prototype.addLut = function (id, image, size) {
    var gl = this.gl;
    var tex = this.createTexture(gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    this.lutTextures[id] = tex;
    this.lutSize = size || this.lutSize;
    gl.uniform1f(this.uniforms.uLutSize, this.lutSize);
  };

  LutRenderer.prototype.useLut = function (id) {
    this.activeLut = id;
  };

  LutRenderer.prototype.setIntensity = function (value) {
    this.intensity = Math.max(0, Math.min(1, value));
  };

  LutRenderer.prototype.setBypass = function (on) {
    this.bypass = !!on;
  };

  LutRenderer.prototype.setMirror = function (on) {
    this.mirror = !!on;
  };

  LutRenderer.prototype.maxTextureSize = function () {
    var gl = this.gl;
    if (!gl) { return 4096; }
    return gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
  };

  /** Release the GL context (browsers cap how many contexts a page may hold). */
  LutRenderer.prototype.dispose = function () {
    var gl = this.gl;
    if (!gl) { return; }
    var ext = gl.getExtension('WEBGL_lose_context');
    if (ext) { ext.loseContext(); }
    this.gl = null;
  };

  /**
   * Size the drawing buffer to the display box.
   * maxLongSide keeps mobile GPUs off huge buffers (camera preview, stills).
   */
  LutRenderer.prototype.resize = function (maxLongSide) {
    var dpr = Math.min(global.devicePixelRatio || 1, GPU_DPR_CAP);
    var w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    var h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (maxLongSide) {
      var long = Math.max(w, h);
      if (long > maxLongSide) {
        var k = maxLongSide / long;
        w = Math.max(1, Math.round(w * k));
        h = Math.max(1, Math.round(h * k));
      }
    }
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  };

  /**
   * Draw one frame.
   * source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement
   * options.width/height: explicit drawing-buffer size (stills)
   * options.maxLongSide: cap for the drawing buffer when auto-sizing
   * options.fit: 'cover' (crop to fill) | 'contain' (letterbox) | 'stretch'
   * options.upload: force (true) or skip (false) the texture upload; by default
   *   video uploads every frame and stills upload once per element.
   */
  LutRenderer.prototype.render = function (source, options) {
    var gl = this.gl;
    if (!gl || !source) { return false; }
    options = options || {};

    var sw = source.videoWidth || source.naturalWidth || source.width || 0;
    var sh = source.videoHeight || source.naturalHeight || source.height || 0;
    if (!sw || !sh) { return false; }
    if (source.tagName === 'VIDEO' && source.readyState < 2) { return false; }

    if (options.width && options.height) {
      if (this.canvas.width !== options.width || this.canvas.height !== options.height) {
        this.canvas.width = options.width;
        this.canvas.height = options.height;
      }
    } else {
      this.resize(options.maxLongSide);
    }

    var cw = this.canvas.width;
    var ch = this.canvas.height;

    var cropX = 1;
    var cropY = 1;
    var vx = 0, vy = 0, vw = cw, vh = ch;
    var fit = options.fit || (options.width ? 'stretch' : 'cover');
    if (fit === 'cover' || fit === 'contain') {
      var canvasAspect = cw / ch;
      var sourceAspect = sw / sh;
      if (fit === 'cover') {
        if (sourceAspect > canvasAspect) { cropX = canvasAspect / sourceAspect; }
        else { cropY = sourceAspect / canvasAspect; }
      } else {
        if (sourceAspect > canvasAspect) {
          vh = Math.round(cw / sourceAspect);
          vy = Math.round((ch - vh) / 2);
        } else {
          vw = Math.round(ch * sourceAspect);
          vx = Math.round((cw - vw) / 2);
        }
      }
    }

    if (vw !== cw || vh !== ch) {
      gl.clearColor(0.043, 0.043, 0.051, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.viewport(vx, vy, vw, vh);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
    var needsUpload = options.upload;
    if (needsUpload === undefined) {
      needsUpload = source.tagName === 'VIDEO' || this.uploadedSource !== source;
    }
    if (needsUpload) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      this.uploadedSource = source;
      this.uploads = (this.uploads || 0) + 1;
      // the on-screen renderer (not the one-shot export one)
      if (!this.preserveDrawingBuffer) {
        global.__previewUploads = (global.__previewUploads || 0) + 1;
      }
    }

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.activeLut ? this.lutTextures[this.activeLut] : null);

    gl.useProgram(this.program);
    gl.uniform1f(this.uniforms.uIntensity, this.activeLut ? this.intensity : 0);
    gl.uniform1f(this.uniforms.uBypass, this.bypass ? 1 : 0);
    gl.uniform1f(this.uniforms.uMirror, this.mirror ? 1 : 0);
    gl.uniform2f(this.uniforms.uCrop, cropX, cropY);
    gl.uniform1f(this.uniforms.uLutSize, this.lutSize);
    gl.uniform1i(this.uniforms.uTex, 0);
    gl.uniform1i(this.uniforms.uLut, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  };

  /** Copy a source into a 2D canvas at exactly w x h (GPU-free pre-scale). */
  function scaleToCanvas(source, w, h) {
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d', { alpha: false });
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) { ctx.imageSmoothingQuality = 'high'; }
    ctx.drawImage(source, 0, 0, w, h);
    return canvas;
  }

  /**
   * Render a still at full resolution into a fresh canvas (no crop).
   * The source is pre-scaled to the GPU limit so a 48MP photo never fails its
   * texture upload. Resolves to { canvas, renderer, width, height }.
   */
  LutRenderer.renderStill = function (source, lutImage, lutSize, intensity) {
    return new Promise(function (resolve, reject) {
      try {
        var sw = source.videoWidth || source.naturalWidth || source.width;
        var sh = source.videoHeight || source.naturalHeight || source.height;
        if (!sw || !sh) { resolve(null); return; }

        var canvas = document.createElement('canvas');
        var renderer = new LutRenderer(canvas, { preserveDrawingBuffer: true });
        var maxDim = Math.min(4096, renderer.maxTextureSize());
        var scale = Math.min(1, maxDim / Math.max(sw, sh));
        var w = Math.max(1, Math.round(sw * scale));
        var h = Math.max(1, Math.round(sh * scale));

        var upload = source;
        if (scale < 1) { upload = scaleToCanvas(source, w, h); }

        renderer.addLut('still', lutImage, lutSize);
        renderer.useLut('still');
        renderer.setIntensity(intensity);
        var drawn = renderer.render(upload, { width: w, height: h, fit: 'stretch' });
        if (!drawn) { resolve(null); return; }
        resolve({ canvas: canvas, renderer: renderer, width: w, height: h });
      } catch (error) {
        reject(error);
      }
    });
  };

  global.LutRenderer = LutRenderer;
})(window);
