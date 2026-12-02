/* Batched network primitives. Labels, arrows and other overlays remain on Canvas 2D. */
window.createNetworkGpuRenderer = async function (device, format) {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgpu');
    if (!context) throw new Error('WebGPU canvas unavailable');
    context.configure({ device, format, alphaMode: 'premultiplied' });
    const linkCoverageShader = `
fn linkCoverage(distance: f32, halfWidth: f32) -> f32 {
 let footprint = max(length(vec2f(dpdx(distance), dpdy(distance))), 0.0001);
 let nearEdge = clamp((halfWidth + 0.5 * footprint - abs(distance)) / footprint, 0.0, 1.0);
 let farEdge = clamp((-halfWidth + 0.5 * footprint - abs(distance)) / footprint, 0.0, 1.0);
 return nearEdge - farEdge;
}`;
    const module = device.createShaderModule({ code: `
struct Item { geometry: vec4f, extra: vec4f, color: vec4f, border: vec4f };
struct View { size: vec2f, offset: vec2f, scale: f32, kind: f32, pad: vec2f };
@group(0) @binding(0) var<storage, read> items: array<Item>;
@group(0) @binding(1) var<uniform> view: View;
struct Out { @builtin(position) pos: vec4f, @location(0) local: vec2f, @location(1) color: vec4f, @location(2) border: vec4f, @location(3) inner: f32, @location(4) lineDistance: f32, @location(5) lineHalfWidth: f32 };
${linkCoverageShader}
@vertex fn vs(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Out {
 let corners = array<vec2f, 6>(vec2f(-1.,-1.),vec2f(1.,-1.),vec2f(-1.,1.),vec2f(-1.,1.),vec2f(1.,-1.),vec2f(1.,1.));
 let item = items[i]; let c = corners[v]; var p: vec2f; var inner = 0.0; var lineDistance = 0.0; var lineHalfWidth = 0.0;
 if (view.kind < 0.5) {
   let radius = max(item.geometry.z, 0.0); let halfBorder = max(item.extra.x, 0.0) * 0.5;
   let outer = max(radius + halfBorder, 0.0001); p = item.geometry.xy + c * outer;
   inner = max(0.0, radius - halfBorder) / outer;
 } else {
   let delta = item.geometry.zw - item.geometry.xy; let len = length(delta);
   var normal = vec2f(0., 1.); if (len > 0.00001) { normal = vec2f(-delta.y, delta.x) / len; }
   lineHalfWidth = max(item.extra.x * view.scale * 0.5, 0.0);
   let expandedHalfWidth = lineHalfWidth + 1.0;
   lineDistance = c.y * expandedHalfWidth;
   p = mix(item.geometry.xy, item.geometry.zw, (c.x + 1.) * 0.5) + normal * lineDistance / max(view.scale, 0.000001);
 }
 let screen = p * view.scale + view.offset; var o: Out;
 o.pos = vec4f(screen.x / view.size.x * 2. - 1., 1. - screen.y / view.size.y * 2., 0., 1.);
 o.local = c; o.color = item.color; o.border = item.border; o.inner = inner; o.lineDistance = lineDistance; o.lineHalfWidth = lineHalfWidth; return o;
}
@fragment fn fs(in: Out) -> @location(0) vec4f {
 if (view.kind < 0.5) {
   let d = length(in.local); let aa = max(length(vec2f(dpdx(d), dpdy(d))), 0.0001); let coverage = 1. - smoothstep(1. - aa, 1. + aa, d);
   let edge = smoothstep(in.inner - aa, in.inner + aa, d); let color = mix(in.color, in.border, edge);
   return vec4f(color.rgb, color.a * coverage);
 }
 return vec4f(in.color.rgb, in.color.a * linkCoverage(in.lineDistance, in.lineHalfWidth));
}` });
    const info = await module.getCompilationInfo();
    const errors = info.messages.filter(message => message.type === 'error');
    if (errors.length) throw new Error(errors.map(message => message.message).join('; '));
    const pipeline = await device.createRenderPipelineAsync({
        layout: 'auto', vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format, blend: { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }] }, primitive: { topology: 'triangle-list' }
    });
    const linkModule = device.createShaderModule({ code: `
struct Style { extra: vec4f, color: vec4f };
struct View { size: vec2f, offset: vec2f, scale: f32, kind: f32, pad: vec2f };
@group(0) @binding(0) var<storage, read> endpoints: array<vec2u>;
@group(0) @binding(1) var<storage, read> styles: array<Style>;
@group(0) @binding(2) var<uniform> view: View;
@group(0) @binding(3) var<storage, read> positions: array<f32>;
struct Out { @builtin(position) pos: vec4f, @location(0) color: vec4f, @location(1) lineDistance: f32, @location(2) lineHalfWidth: f32 };
${linkCoverageShader}
@vertex fn vs(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Out {
 let corners = array<vec2f, 6>(vec2f(-1.,-1.),vec2f(1.,-1.),vec2f(-1.,1.),vec2f(-1.,1.),vec2f(1.,-1.),vec2f(1.,1.));
 let c = corners[v]; let stride = u32(view.kind); let indices = endpoints[i];
 let sourceOffset = indices.x * stride; let targetOffset = indices.y * stride;
 let sourcePosition = vec2f(positions[sourceOffset], positions[sourceOffset + 1u]);
 let targetPosition = vec2f(positions[targetOffset], positions[targetOffset + 1u]);
 let delta = targetPosition - sourcePosition; let len = length(delta);
 var normal = vec2f(0., 1.); if (len > 0.00001) { normal = vec2f(-delta.y, delta.x) / len; }
 let lineHalfWidth = max(styles[i].extra.x * view.scale * 0.5, 0.0);
 let lineDistance = c.y * (lineHalfWidth + 1.0);
 let p = mix(sourcePosition, targetPosition, (c.x + 1.) * 0.5) + normal * lineDistance / max(view.scale, 0.000001);
 let screen = p * view.scale + view.offset; var out: Out;
 out.pos = vec4f(screen.x / view.size.x * 2. - 1., 1. - screen.y / view.size.y * 2., 0., 1.); out.color = styles[i].color; out.lineDistance = lineDistance; out.lineHalfWidth = lineHalfWidth; return out;
}
@fragment fn fs(in: Out) -> @location(0) vec4f { return vec4f(in.color.rgb, in.color.a * linkCoverage(in.lineDistance, in.lineHalfWidth)); }
` });
    const linkInfo = await linkModule.getCompilationInfo();
    const linkErrors = linkInfo.messages.filter(message => message.type === 'error');
    if (linkErrors.length) throw new Error(linkErrors.map(message => message.message).join('; '));
    const linkPipeline = await device.createRenderPipelineAsync({
        layout: 'auto', vertex: { module: linkModule, entryPoint: 'vs' }, fragment: { module: linkModule, entryPoint: 'fs', targets: [{ format, blend: { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }] }, primitive: { topology: 'triangle-list' }
    });
    const uniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    let buffer = null, capacity = 0, bindGroup = null;
    let linkEndpoints = null, linkStyles = null, linkCapacity = 0, linkBindGroup = null;
    let nodePositions = null, nodeCapacity = 0, boundNodeBuffer = null;
    const viewData = new Float32Array(8);
    function updateView(transform, kind) {
        viewData[0] = canvas.width; viewData[1] = canvas.height;
        viewData[2] = transform.x; viewData[3] = transform.y; viewData[4] = transform.k; viewData[5] = kind;
        device.queue.writeBuffer(uniform, 0, viewData);
    }
    function submitAndCopy(ctx, activePipeline, activeBindGroup, count, timings) {
        let start = performance.now();
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'store' }] });
        pass.setPipeline(activePipeline); pass.setBindGroup(0, activeBindGroup); pass.draw(6, count); pass.end(); device.queue.submit([encoder.finish()]);
        if (timings) timings('render.encodeAndSubmit', performance.now() - start);
        start = performance.now();
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.drawImage(canvas, 0, 0); ctx.restore();
        if (timings) timings('render.canvasCopy', performance.now() - start);
    }
    return {
        draw(ctx, items, count, kind, transform, timings) {
            if (!count) return;
            const start = performance.now();
            if (canvas.width !== ctx.canvas.width || canvas.height !== ctx.canvas.height) { canvas.width = ctx.canvas.width; canvas.height = ctx.canvas.height; }
            const byteLength = count * 16 * Float32Array.BYTES_PER_ELEMENT;
            if (byteLength > capacity) {
                buffer?.destroy();
                capacity = Math.max(1024, 2 ** Math.ceil(Math.log2(byteLength)));
                buffer = device.createBuffer({ size: capacity, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
                bindGroup = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer } }, { binding: 1, resource: { buffer: uniform } }] });
            }
            device.queue.writeBuffer(buffer, 0, items.buffer, items.byteOffset, byteLength);
            updateView(transform, kind);
            if (timings) timings('render.bufferUpload', performance.now() - start);
            submitAndCopy(ctx, pipeline, bindGroup, count, timings);
        },
        drawCachedLinks(ctx, endpoints, positions, nodeCount, styles, count, endpointsChanged, stylesChanged, sharedPositions, transform, timings) {
            if (!count) return;
            const start = performance.now();
            if (canvas.width !== ctx.canvas.width || canvas.height !== ctx.canvas.height) { canvas.width = ctx.canvas.width; canvas.height = ctx.canvas.height; }
            if (count > linkCapacity) {
                linkEndpoints?.destroy(); linkStyles?.destroy();
                linkCapacity = 2 ** Math.ceil(Math.log2(count));
                linkEndpoints = device.createBuffer({ size: linkCapacity * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
                linkStyles = device.createBuffer({ size: linkCapacity * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
                linkBindGroup = null;
                endpointsChanged = true;
                stylesChanged = true;
            }
            if (!sharedPositions && nodeCount > nodeCapacity) {
                nodePositions?.destroy();
                nodeCapacity = 2 ** Math.ceil(Math.log2(Math.max(1, nodeCount)));
                nodePositions = device.createBuffer({ size: nodeCapacity * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
                linkBindGroup = null;
            }
            const positionBuffer = sharedPositions || nodePositions;
            if (!positionBuffer) throw new Error('Node positions unavailable for link rendering');
            if (!linkBindGroup || boundNodeBuffer !== positionBuffer) {
                linkBindGroup = device.createBindGroup({ layout: linkPipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: linkEndpoints } }, { binding: 1, resource: { buffer: linkStyles } }, { binding: 2, resource: { buffer: uniform } }, { binding: 3, resource: { buffer: positionBuffer } }] });
                boundNodeBuffer = positionBuffer;
            }
            if (endpointsChanged) {
                const endpointStart = performance.now();
                device.queue.writeBuffer(linkEndpoints, 0, endpoints.buffer, endpoints.byteOffset, count * 8);
                if (timings) timings('render.linkEndpointUpload', performance.now() - endpointStart);
            }
            if (!sharedPositions) {
                const nodeStart = performance.now();
                device.queue.writeBuffer(nodePositions, 0, positions.buffer, positions.byteOffset, nodeCount * 8);
                if (timings) timings('render.nodePositionUpload', performance.now() - nodeStart);
            } else if (timings) timings('render.sharedPhysicsPositions', 0);
            if (stylesChanged) {
                const styleStart = performance.now();
                device.queue.writeBuffer(linkStyles, 0, styles.buffer, styles.byteOffset, count * 32);
                if (timings) timings('render.linkStyleUpload', performance.now() - styleStart);
            }
            updateView(transform, sharedPositions ? 16 : 2);
            if (timings) timings('render.bufferUpload', performance.now() - start);
            submitAndCopy(ctx, linkPipeline, linkBindGroup, count, timings);
        },
        destroy() { buffer?.destroy(); linkEndpoints?.destroy(); linkStyles?.destroy(); nodePositions?.destroy(); uniform.destroy(); context.unconfigure(); }
    };
};
