// Draws the solid trains of the 3D map. The map's own blocks can only sit level, each at its own height,
// so carriages would hop one by one over every river bank. Here a train follows one smooth track.
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapLibre } from 'maplibre-gl';
import type { Paint, Slice } from './coaches.ts';

export interface SolidTrain { slices: Slice[]; /** Track height in metres at even steps from tail to front. */ heights: number[]; side: string; roof: string; band: string }

const GLASS = '#121826', UNDER = '#2a3040';
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

const VERTEX = `#version 300 es
uniform mat4 u_matrix;
in vec3 a_at;
in vec3 a_color;
out vec3 v_color;
void main() { v_color = a_color; gl_Position = u_matrix * vec4(a_at, 1.0); }`;
const FRAGMENT = `#version 300 es
precision mediump float;
in vec3 v_color;
out vec4 color;
void main() { color = vec4(v_color, 1.0); }`;

export class SolidLayer implements CustomLayerInterface {
  readonly id = 'solid';
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;
  private map: MapLibre | null = null;
  private program: WebGLProgram | null = null;
  private buffer: WebGLBuffer | null = null;
  private data: Float32Array<ArrayBuffer> = new Float32Array(0);
  private count = 0;
  private fresh = false;
  /** Points are stored from here, since the graphics card's numbers are too coarse for a whole planet. */
  private origin = { x: 0, y: 0 };

  onAdd(map: MapLibre, gl: WebGL2RenderingContext) {
    this.map = map;
    const program = gl.createProgram()!;
    for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    this.program = program;
    this.buffer = gl.createBuffer();
    this.fresh = this.count > 0;
  }

  onRemove(_map: MapLibre, gl: WebGL2RenderingContext) {
    gl.deleteProgram(this.program);
    gl.deleteBuffer(this.buffer);
    this.program = this.buffer = this.map = null;
  }

  set(trains: SolidTrain[]) {
    if (!this.map || (!trains.length && !this.count)) return;
    const center = this.map.getCenter();
    const { x, y } = MercatorCoordinate.fromLngLat(center);
    const up = MercatorCoordinate.fromLngLat(center).meterInMercatorCoordinateUnits();
    // Light from the upper left of the screen, whichever way the map is turned.
    const angle = ((this.map.getBearing() - 50) * Math.PI) / 180;
    this.origin = { x, y };
    const next = build(trains, x, y, up, [Math.sin(angle), -Math.cos(angle)]);
    this.data = next;
    this.count = next.length / 6;
    this.fresh = true;
    this.map.triggerRepaint();
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext, { defaultProjectionData }: CustomRenderMethodInput) {
    if (!this.count || !this.program) return;
    const m = defaultProjectionData.mainMatrix;
    const { x, y } = this.origin;
    const matrix = new Float32Array(16);
    for (let i = 0; i < 16; i++) matrix[i] = i < 12 ? m[i] : m[i - 12] * x + m[i - 8] * y + m[i];
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.program, 'u_matrix'), false, matrix);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    if (this.fresh) gl.bufferData(gl.ARRAY_BUFFER, this.data, gl.DYNAMIC_DRAW);
    this.fresh = false;
    for (const [name, offset] of [['a_at', 0], ['a_color', 12]] as const) {
      const slot = gl.getAttribLocation(this.program, name);
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, 3, gl.FLOAT, false, 24, offset);
    }
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLES, 0, this.count);
  }
}

/** Triangles for every wall and roof: place (from the origin) and colour, six numbers a corner. */
function build(trains: SolidTrain[], ox: number, oy: number, up: number, light: [number, number]): Float32Array<ArrayBuffer> {
  let size = 0;
  for (const t of trains) for (const s of t.slices) size += ((s.ring.length - 1) * 6 + (s.ring.length - 3) * 3) * 6;
  const out = new Float32Array(size);
  let n = 0;
  for (const { slices, heights, side, roof, band } of trains) {
    const last = heights.length - 1;
    const groundAt = (share: number) => {
      const i = Math.min(last - 1, Math.floor(share * last));
      return heights[i] + (heights[i + 1] - heights[i]) * (share * last - i);
    };
    const paints: Record<Paint, number[]> = { side: rgb(side), roof: rgb(roof), band: rgb(band), glass: rgb(GLASS), under: rgb(UNDER) };
    for (const { ring, share, base, top, paint } of slices) {
      const color = paints[paint];
      const at = ring.map((p, i) => {
        const { x, y } = MercatorCoordinate.fromLngLat(p);
        const ground = groundAt(share[i]);
        return [x - ox, y - oy, (ground + base) * up, (ground + top) * up] as const;
      });
      const put = (p: (typeof at)[number], high: boolean, tone: number) => {
        out[n++] = p[0]; out[n++] = p[1]; out[n++] = high ? p[3] : p[2];
        for (const part of color) out[n++] = part * tone;
      };
      for (let i = 0; i < at.length - 1; i++) {
        const a = at[i], b = at[i + 1];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const facing = ((-dy * light[0] + dx * light[1]) / (Math.hypot(dx, dy) || 1)) * SPIN;
        const tone = 0.85 + 0.12 * facing;
        put(a, false, tone); put(b, false, tone); put(b, true, tone);
        put(a, false, tone); put(b, true, tone); put(a, true, tone);
      }
      // The ring goes up one side and back down the other, so opposite corners pair up into a roof.
      for (let i = 0, j = at.length - 2; i < j; i++, j--) {
        if (i + 1 < j) { put(at[i], true, 1); put(at[i + 1], true, 1); put(at[j], true, 1); }
        if (i + 1 < j - 1) { put(at[i + 1], true, 1); put(at[j - 1], true, 1); put(at[j], true, 1); }
      }
    }
  }
  return out.subarray(0, n);
}
/** Rings run up the right side first; with y pointing south, this makes walls face outwards. */
const SPIN = -1;
