/**
 * The interaction layer of the Story page, as strings for the server-rendered document.
 * Every effect is computed from the original photo on a canvas that is empty while idle,
 * so what a reader sees at rest is exactly the original photo.
 * Written without template literals so it can sit inside the page template unchanged.
 */

export const motionEngineCss = `
.stage{position:relative;line-height:0}
.stage img{display:block;width:100%;height:auto}
.stage canvas{position:absolute;inset:0;width:100%;height:100%;border-radius:var(--radius);pointer-events:none}
.stage[data-ready]{touch-action:pan-y}
.hotspot{position:absolute;width:44px;height:44px;padding:0;border:0;background:none;transform:translate(-50%,-50%);cursor:grab;touch-action:none;line-height:0;opacity:0;animation:hotspot-in .18s ease-out .3s forwards}
.hotspot::before{content:"";position:absolute;left:11px;top:11px;width:22px;height:22px;box-sizing:border-box;border:1.5px solid #fff;border-radius:50%;box-shadow:0 0 0 1px rgb(0 0 0/.35)}
.hotspot::after{content:"";position:absolute;left:20px;top:20px;width:4px;height:4px;border-radius:50%;background:#fff;box-shadow:0 0 0 1px rgb(0 0 0/.35)}
.hotspot .hint{position:absolute;left:50%;top:100%;transform:translateX(-50%);white-space:nowrap;padding:.2rem .6rem;border-radius:999px;background:rgb(20 16 12/.82);color:#fff;font-size:.8rem;line-height:1.4;opacity:0;pointer-events:none;transition:opacity .15s}
.hotspot:hover .hint,.hotspot:focus-visible .hint{opacity:1}
.stage[data-active] .hotspot{opacity:0;transition:opacity .1s;animation:none}
.stage[data-reduced] .hotspot,.stage:not([data-ready]) .hotspot{display:none}
@keyframes hotspot-in{to{opacity:1}}
`;

export const motionEngineScript = `
(function(){
  var figures=document.querySelectorAll('figure.motion');
  if(!figures.length) return;
  var reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
  function clamp(v,a,b){return Math.max(a,Math.min(b,v));}
  function bbox(poly){var x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;poly.forEach(function(p){x0=Math.min(x0,p[0]);y0=Math.min(y0,p[1]);x1=Math.max(x1,p[0]);y1=Math.max(y1,p[1]);});return {x:x0,y:y0,w:x1-x0,h:y1-y0};}
  function path(c,poly){c.beginPath();poly.forEach(function(p,i){if(i)c.lineTo(p[0],p[1]);else c.moveTo(p[0],p[1]);});c.closePath();}
  function inside(pt,poly){var ins=false;for(var i=0,j=poly.length-1;i<poly.length;j=i++){var a=poly[i],b=poly[j];if((a[1]>pt[1])!==(b[1]>pt[1])&&pt[0]<(b[0]-a[0])*(pt[1]-a[1])/(b[1]-a[1])+a[0])ins=!ins;}return ins;}

  function setup(fig){
    var cfg;try{cfg=JSON.parse(fig.getAttribute('data-motion'));}catch(e){return;}
    var stage=fig.querySelector('.stage'),img=stage.querySelector('img'),cv=stage.querySelector('canvas'),btn=stage.querySelector('.hotspot');
    var ctx=cv.getContext('2d');if(!ctx||!btn)return;
    var W=0,H=0,k=1,poly=[],raf=0,drag=null,level=0,vec=[0,0],path_=0,t0=0;
    function fit(){
      var r=img.getBoundingClientRect();if(!r.width||!img.naturalWidth)return false;
      W=r.width;H=r.height;k=W/img.naturalWidth;var d=Math.min(window.devicePixelRatio||1,2);
      cv.width=Math.round(W*d);cv.height=Math.round(H*d);ctx.setTransform(d,0,0,d,0,0);
      poly=cfg.region.map(function(p){return [p[0]*W,p[1]*H];});
      btn.style.left=(cfg.anchor[0]*100)+'%';btn.style.top=(cfg.anchor[1]*100)+'%';
      return true;
    }
    function clear(){ctx.clearRect(0,0,W,H);}
    function base(){ctx.clearRect(0,0,W,H);ctx.drawImage(img,0,0,W,H);}

    /* Warps the action area as a grid of small tiles. Each tile moves by a smooth field that is zero at the
       border of the area, so nothing tears and everything outside stays the original photo. */
    function mesh(b,fn){
      var tile=clamp(Math.round(Math.sqrt(b.w*b.h)/55),4,10),nw=img.naturalWidth,nh=img.naturalHeight;
      base();ctx.save();path(ctx,poly);ctx.clip();
      for(var y=b.y;y<b.y+b.h;y+=tile){
        for(var x=b.x;x<b.x+b.w;x+=tile){
          var u=(x+tile/2-b.x)/b.w,v=(y+tile/2-b.y)/b.h,win=Math.sin(Math.PI*clamp(u,0,1))*Math.sin(Math.PI*clamp(v,0,1));
          var o=fn(x+tile/2,y+tile/2,win);
          var pad=tile*0.45;/* tiles overlap their neighbours, so moving rows never open a gap */
          ctx.drawImage(img,(x-pad)*nw/W,(y-pad)*nh/H,(tile+2*pad)*nw/W,(tile+2*pad)*nh/H,x-pad+o[0],y-pad+o[1],tile+2*pad,tile+2*pad);
        }
      }
      ctx.restore();
    }
    var effects={
      fur:function(now){
        var g=cfg.grain,len=Math.hypot(g[0],g[1])||1,gx=g[0]/len,gy=g[1]/len,b=bbox(poly),shift=cfg.max_shift_px*k*level;
        mesh(b,function(x,y,win){
          var wave=0.55+0.45*Math.sin(now*0.006+(x*gy-y*gx)*0.045);
          var m=shift*win*wave;return [gx*m,gy*m];
        });
      },
      glass:function(){
        var bead=cfg.beads[0],sx=bead.center[0]*W,sy=bead.center[1]*H,limit=cfg.travel_limit_px*k;
        var vx=vec[0],vy=vec[1],l=Math.hypot(vx,vy);if(l>limit){vx*=limit/l;vy*=limit/l;}
        var px=sx+vx,py=sy+vy,rx=bead.radii_px[0]*k,ry=bead.radii_px[1]*k;
        base();
        ctx.save();ctx.globalAlpha=0.28*Math.min(1,l/(limit*0.4+1));ctx.strokeStyle='#fff';ctx.lineWidth=Math.max(1.5,rx*0.45);ctx.lineCap='round';
        ctx.beginPath();ctx.moveTo(sx,sy);ctx.lineTo(px,py);ctx.stroke();ctx.restore();
        ctx.save();ctx.beginPath();ctx.ellipse(px,py,rx,ry,0,0,Math.PI*2);ctx.clip();
        ctx.translate(px,py);ctx.scale(1.35,1.35);ctx.translate(-px,-py);ctx.drawImage(img,0,0,W,H);ctx.restore();
        ctx.save();ctx.beginPath();ctx.ellipse(px,py,rx,ry,0,0,Math.PI*2);ctx.strokeStyle='rgba(255,255,255,.55)';ctx.lineWidth=1.2;ctx.stroke();
        ctx.beginPath();ctx.ellipse(px-rx*0.3,py-ry*0.35,rx*0.22,ry*0.16,-0.5,0,Math.PI*2);ctx.fillStyle='rgba(255,255,255,.55)';ctx.fill();ctx.restore();
      },
      fabric:function(){
        var b=bbox(poly),a=[cfg.anchor[0]*W,cfg.anchor[1]*H],max=cfg.max_pull_px*k*cfg.strength;
        var vx=vec[0],vy=vec[1],l=Math.hypot(vx,vy);if(l>max){vx*=max/l;vy*=max/l;}
        var sx=Math.max(10,b.w*0.3),sy=Math.max(10,b.h*0.3);
        mesh(b,function(x,y,win){
          var f=Math.exp(-(Math.pow((x-a[0])/sx,2)+Math.pow((y-a[1])/sy,2)))*Math.sqrt(win);
          return [vx*f*0.6,vy*f];
        });
      }
    };
    var draw=effects[cfg.effect==='fur_stroke'?'fur':cfg.effect==='glass_bead_drag'?'glass':'fabric'];

    function frame(now){
      raf=0;if(!fit())return;
      if(drag&&drag.demo){var u=clamp((now-drag.start)/drag.length,0,1);level=Math.sin(u*Math.PI);vec=[drag.dir[0]*level,drag.dir[1]*level];if(u>=1){finish();return;}}
      else if(!drag&&level>0){
        var settle=cfg.effect==='fur_stroke'?cfg.settle_ms:cfg.effect==='glass_bead_drag'?cfg.release_delay_ms+450:650;
        var q=clamp((now-t0)/settle,0,1),e=1-Math.pow(1-q,3);
        level=drag?level:level0*(1-e);vec=[vec0[0]*(1-e),vec0[1]*(1-e)];if(q>=1){finish();return;}
      }
      draw(now);raf=requestAnimationFrame(frame);
    }
    var level0=0,vec0=[0,0];
    function finish(){level=0;vec=[0,0];drag=null;clear();stage.removeAttribute('data-active');}
    function kick(){if(!raf)raf=requestAnimationFrame(frame);}
    function demoDir(){
      if(cfg.effect==='glass_bead_drag')return [cfg.sweep_px[0]*k*2,cfg.sweep_px[1]*k*2];
      if(cfg.effect==='fabric_pull')return [0,cfg.max_pull_px*k*cfg.strength];
      return [0,0];
    }
    function demo(){
      if(drag||level>0)return;fit();stage.setAttribute('data-active','');
      drag={demo:true,start:performance.now(),length:cfg.effect==='fur_stroke'?cfg.hover_ms+700:1300,dir:demoDir()};
      level=0;kick();
    }
    function local(e){var r=stage.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];}
    function begin(e){
      if(reduced.matches||(drag&&drag.demo))return;
      if(e.target!==btn&&(e.pointerType==='touch'||!inside(local(e),poly)))return;
      if(!fit())return;drag={x:local(e)[0],y:local(e)[1],moved:0,pointer:e.pointerId};path_=0;level=0;vec=[0,0];
      stage.setAttribute('data-active','');try{stage.setPointerCapture(e.pointerId);}catch(x){}kick();
    }
    function move(e){
      if(!drag||drag.demo||drag.pointer!==e.pointerId)return;
      var p=local(e),dx=p[0]-drag.x,dy=p[1]-drag.y;vec=[dx,dy];drag.moved=Math.max(drag.moved,Math.hypot(dx,dy));
      path_=Math.max(path_,Math.hypot(dx,dy));level=clamp(path_/(90*k+30),0,1);kick();
    }
    function end(e){
      if(!drag||drag.demo||drag.pointer!==e.pointerId)return;
      var tap=drag.moved<6;drag=null;
      try{stage.releasePointerCapture(e.pointerId);}catch(x){}
      if(tap){finish();demo();return;}
      level0=level;vec0=vec.slice();t0=performance.now();kick();
    }
    stage.addEventListener('pointerdown',begin);stage.addEventListener('pointermove',move);
    stage.addEventListener('pointerup',end);stage.addEventListener('pointercancel',end);
    btn.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();demo();}});
    function apply(){if(reduced.matches){stage.setAttribute('data-reduced','');finish();}else stage.removeAttribute('data-reduced');}
    reduced.addEventListener('change',apply);apply();
    function ready(){if(fit()){stage.setAttribute('data-ready','');}}
    if(img.complete)ready();else img.addEventListener('load',ready);
    window.addEventListener('resize',function(){if(!drag&&level===0)fit();});
  }
  Array.prototype.forEach.call(figures,setup);
})();
`;
