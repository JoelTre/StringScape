// Cell templates and layouts use nanometres throughout. Dimensions are schematic defaults.
(function(root){'use strict';
const templates={
 'gram-negative':{label:'Gram-negative bacterium',shape:'capsule',width:2000,height:1000,membranes:[{id:'outer',shape:'capsule',label:'Outer membrane',cx:1000,cy:500,rx:1000,ry:500,thickness:5,top:'extracellular',bottom:'periplasm'},{id:'plasma',shape:'capsule',label:'Plasma membrane',cx:1000,cy:500,rx:975,ry:475,thickness:5,top:'periplasm',bottom:'cytoplasm'}]},
 'gram-positive':{label:'Gram-positive bacterium',shape:'capsule',width:2000,height:1000,membranes:[{id:'plasma',shape:'capsule',label:'Plasma membrane',cx:1000,cy:500,rx:970,ry:470,thickness:5,top:'extracellular',bottom:'cytoplasm'}]},
 eukaryote:{label:'Eukaryote',width:8000,height:6000,membranes:[{id:'plasma',label:'Plasma membrane',cx:4000,cy:3000,rx:4000,ry:3000,thickness:5,top:'extracellular',bottom:'cytoplasm'}, {id:'er',label:'Endoplasmic reticulum membrane',cx:1850,cy:4000,rx:500,ry:300,thickness:5,top:'cytoplasm',bottom:'er'}, {id:'golgi',label:'Golgi membrane',cx:6400,cy:3650,rx:400,ry:250,thickness:5,top:'cytoplasm',bottom:'golgi'}, {id:'lysosome',label:'Lysosomal membrane',cx:5750,cy:1550,rx:250,ry:250,thickness:5,top:'cytoplasm',bottom:'lysosome'}, {id:'nucleus-outer',label:'Nuclear outer membrane',cx:3150,cy:2800,rx:1250,ry:1000,thickness:5,top:'cytoplasm',bottom:'nucleus'}, {id:'nucleus',label:'Nuclear inner membrane',cx:3150,cy:2800,rx:1220,ry:970,thickness:5,top:'cytoplasm',bottom:'nucleus'}, {id:'mitochondrion-outer',label:'Mitochondrial outer membrane',cx:5900,cy:2500,rx:800,ry:420,thickness:5,top:'cytoplasm',bottom:'mitochondrion'}, {id:'mitochondrion',label:'Mitochondrial inner membrane',cx:5900,cy:2500,rx:775,ry:395,thickness:5,top:'cytoplasm',bottom:'mitochondrion'}, {id:'chloroplast-outer',label:'Chloroplast outer membrane',cx:5100,cy:4350,rx:1200,ry:650,thickness:5,top:'cytoplasm',bottom:'chloroplast',optional:'chloroplast'}, {id:'chloroplast',label:'Chloroplast inner membrane',cx:5100,cy:4350,rx:1175,ry:625,thickness:5,top:'cytoplasm',bottom:'chloroplast',optional:'chloroplast'}, {id:'thylakoid',label:'Thylakoid membrane',cx:5100,cy:4350,rx:700,ry:180,thickness:5,top:'chloroplast',bottom:'thylakoid',optional:'chloroplast'}]}
};
function classify(text){const v=String(text||'').toLowerCase();if(/endoplasmic reticulum membrane/.test(v))return 'er';if(/golgi.*membrane/.test(v))return 'golgi';if(/lysosom.*membrane/.test(v))return 'lysosome';if(/endoplasmic reticulum/.test(v))return 'er-space';if(/golgi/.test(v))return 'golgi-space';if(/lysosom/.test(v))return 'lysosome-space';if(/thylakoid.*membrane/.test(v))return 'thylakoid';if(/mitochondri.*outer membrane/.test(v))return 'mitochondrion-outer';if(/mitochondri.*(inner )?membrane/.test(v))return 'mitochondrion';if(/chloroplast.*outer membrane/.test(v))return 'chloroplast-outer';if(/chloroplast.*membrane/.test(v))return 'chloroplast';if(/nuclear outer membrane/.test(v))return 'nucleus-outer';if(/nuclear (inner )?membrane/.test(v))return 'nucleus';if(/plasma membrane|cell membrane/.test(v))return 'plasma';if(/periplasm/.test(v))return 'periplasm';if(/outer membrane/.test(v))return 'outer';if(/mitochondri/.test(v))return 'mitochondrial-space';if(/chloroplast|plastid/.test(v))return 'chloroplast-space';if(/nucle(us|oplasm|olus)|nuclear/.test(v))return 'nuclear-space';if(/cytoplasm|cytosol|cytosolic/.test(v))return 'cytoplasm';if(/extracellular/.test(v))return 'extracellular';return null;}
function hash(text){let h=2166136261;for(const ch of String(text))h=Math.imul(h^ch.charCodeAt(0),16777619);return (h>>>0)/4294967296;}
// Trace a capsule or ellipse from its centre and half-dimensions. Offset is a
// physical distance, so the three bilayer bands remain parallel on every side.
function trace(ctx,shape,offset=0){
    const {cx,cy}=shape,rx=shape.rx+offset,ry=shape.ry+offset;
    ctx.beginPath();
    if(shape.shape!=='capsule'){ctx.ellipse(cx,cy,rx,ry,0,0,2*Math.PI);return;}
    const half=Math.max(0,rx-ry);
    ctx.moveTo(cx-half,cy-ry);ctx.lineTo(cx+half,cy-ry);
    ctx.arc(cx+half,cy,ry,-Math.PI/2,Math.PI/2);
    ctx.lineTo(cx-half,cy+ry);ctx.arc(cx-half,cy,ry,Math.PI/2,3*Math.PI/2);ctx.closePath();
}
// Sample equal lengths of the capsule's outline, returning its tangent angle.
function capsulePoint(m,fraction){
    const r=m.ry,half=Math.max(0,m.rx-r),straight=2*half,arc=Math.PI*r;
    let distance=((fraction%1)+1)%1*(2*straight+2*arc);
    if(distance<straight)return {x:m.cx-half+distance,y:m.cy-r,angle:0};
    distance-=straight;
    if(distance<arc){const a=-Math.PI/2+distance/r;return {x:m.cx+half+r*Math.cos(a),y:m.cy+r*Math.sin(a),angle:a+Math.PI/2};}
    distance-=arc;
    if(distance<straight)return {x:m.cx+half-distance,y:m.cy+r,angle:Math.PI};
    distance-=straight;const a=Math.PI/2+distance/r;return {x:m.cx-half+r*Math.cos(a),y:m.cy+r*Math.sin(a),angle:a+Math.PI/2};
}
function geometry(template,id,seed){const membrane=template.membranes.find(x=>x.id===id);const a=hash(seed+id)*Math.PI*2;if(membrane){if(membrane.shape==='capsule')return {...capsulePoint(membrane,a/(2*Math.PI)),membrane};const x=membrane.cx+membrane.rx*Math.cos(a),y=membrane.cy+membrane.ry*Math.sin(a);return {x,y,angle:Math.atan2(membrane.ry*Math.cos(a),-membrane.rx*Math.sin(a)),membrane};}
if(id==='periplasm'){const m=template.membranes.find(x=>x.id==='outer'),inner=template.membranes.find(x=>x.id==='plasma');if(!m||!inner)return null;const mid={...m,rx:(m.rx+inner.rx)/2,ry:(m.ry+inner.ry)/2};const point=mid.shape==='capsule'?capsulePoint(mid,a/(2*Math.PI)):{x:mid.cx+mid.rx*Math.cos(a),y:mid.cy+mid.ry*Math.sin(a)};return {...point,angle:0};}
const k=template.label==='Eukaryote'?template.width/8000:template.width/2000;
const compartments={'cytoplasm':[template.width*.5,template.height*.5,template.width*.44,template.height*.44], 'er-space':[1850*k,4000*k,250*k,150*k], 'golgi-space':[6400*k,3650*k,200*k,125*k], 'lysosome-space':[5750*k,1550*k,120*k,120*k], 'nuclear-space':[3150*k,2800*k,650*k,500*k], 'mitochondrial-space':[5900*k,2500*k,400*k,200*k], 'chloroplast-space':[5100*k,4350*k,600*k,300*k], 'periplasm':[template.width*.5,20,template.width*.3,3], 'extracellular':[template.width*.5,-50,template.width*.4,10]};const organelleRoots={'nuclear-space':'nucleus','mitochondrial-space':'mitochondrion','chloroplast-space':'chloroplast','er-space':'er','golgi-space':'golgi','lysosome-space':'lysosome'};if(organelleRoots[id]&&!template.membranes.some(m=>m.id===organelleRoots[id]))return null;const area=compartments[id];if(!area)return null;for(let i=0;i<64;i++){const r=Math.sqrt(hash(seed+'r'+i)),angle=hash(seed+'a'+i)*2*Math.PI,x=area[0]+area[2]*r*Math.cos(angle),y=area[1]+area[3]*r*Math.sin(angle);if(id==='cytoplasm' && template.membranes.some(m=>m.id!=='plasma'&&m.id!=='outer'&&((x-m.cx)/m.rx)**2+((y-m.cy)/m.ry)**2<1))continue;return {x,y,angle:0};}return null;}
const api={templates,classify,geometry,trace,capsulePoint};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.CellLandscapeGeometry=api;
})(typeof window!=='undefined'?window:globalThis);
