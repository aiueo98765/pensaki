const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
`;

export const FULL_VS = HEAD + `
void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(p*2.-1.,0.,1.); }`;

// ---------- 紙の繊維と凹凸（継ぎ目なし）。R:凹凸 G:繊維 B:ゆるい濃淡 A:中くらいのゆらぎ
export const PAPER_FS = HEAD + `
uniform sampler2D uFib; uniform float uSize; out vec4 o;
float h(vec2 p, float per, float s){ p = mod(p, per); vec3 q = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)+s*.137); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vn(vec2 u, float per, float s){ vec2 p=u*per, i=floor(p), f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(h(i,per,s),h(i+vec2(1,0),per,s),f.x), mix(h(i+vec2(0,1),per,s),h(i+vec2(1,1),per,s),f.x), f.y); }
void main(){
  vec2 u = gl_FragCoord.xy/uSize;
  u += (vec2(vn(u,41.,21.),vn(u,41.,22.))-.5)*.021 + (vec2(vn(u,170.,23.),vn(u,170.,24.))-.5)*.0052;
  float a = vn(u,64.,1.)*.22 + vn(u,128.,2.)*.3 + vn(u,256.,3.)*.3 + vn(u,512.,4.)*.18;
  float b = vn(u,5.,5.)*.4 + vn(u,11.,6.)*.3 + vn(u,23.,7.)*.2 + vn(u,47.,8.)*.1;
  float c = vn(u,29.,9.)*.35 + vn(u,61.,10.)*.35 + vn(u,127.,11.)*.3;
  vec2 f = texture(uFib,u).rg;
  a = clamp((a-.5)*1.7+.5,0.,1.); a = mix(a, a*.6+f.r*.5, .35);
  o = vec4(a, f.r, clamp((b-.5)*1.8+.5,0.,1.), clamp((c-.5)*1.9+.5,0.,1.));
}`;

// ---------- ペン先の跡。加算で「平均の厚み・通った回数・半幅」、MAX で「縁からの深さ」
export const DAB_VS = HEAD + `
layout(location=0) in vec4 i0; layout(location=1) in vec4 i1;
uniform vec3 uV; uniform vec2 uRes; uniform float uM;
out vec2 vC; flat out vec3 vD;
void main(){
  vec2 c = vec2(float(gl_VertexID&1), float(gl_VertexID>>1))*2.-1.;
  vec2 R = i0.zw + uM; vec2 l = c*R;
  float cs=cos(i1.x), sn=sin(i1.x);
  vec2 p = i0.xy + vec2(cs*l.x-sn*l.y, sn*l.x+cs*l.y);
  gl_Position = vec4((p-uV.yz)*uV.x/uRes*2.-1., 0., 1.);
  float r = i1.z - i1.x; vec2 u = vec2(cos(r), sin(r));
  float Lu = 1./length(u/R);
  vC = c; vD = vec3(i1.y, i1.w/Lu*.9375, length(R*vec2(-u.y,u.x)));
}`;
export const DAB_FS = HEAD + `
in vec2 vC; flat in vec3 vD; out vec4 o;
void main(){ float a = 1.-dot(vC,vC); if(a<=0.) discard; float k = vD.y*a*a; o = vec4(vD.x*k, k, vD.z*k, a); }`;

// ---------- ひと筆を紙へ。縁・にじみ・濃淡・照りをここで決める
export const BAKE_FS = HEAD + `
uniform sampler2D uS, uPaper; uniform vec3 uV; uniform float uM, uAge;
uniform vec3 uK, uG, uHaloK, uSheenCol; uniform vec4 uSheen; // s0,s1,量,ラメ
uniform vec4 uP1; // edge, feather, soft, ring
uniform vec4 uP2; // mottle, tooth, sheen, halo
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; layout(location=2) out vec4 o2;
void main(){
  vec4 s = texelFetch(uS, ivec2(gl_FragCoord.xy), 0);
  if(s.a<=.002 || s.g<=1e-5) discard;
  float q = s.r/s.g, hwM = s.b/s.g, A = min(s.a,1.), del = sqrt(1.-A);
  float n = A>.04 ? clamp(s.g/pow(A,2.5),1.,3.2) : 1.;
  float hw = max(hwM-uM,.15);
  float e = hwM*(1.-del)-uM;
  vec2 pg = gl_FragCoord.xy/uV.x + uV.yz;
  vec4 a = texture(uPaper, pg/512.), b = texture(uPaper, pg/119.+.31);
  vec4 f = texture(uPaper, pg/37.+.17);
  float wet = clamp(q*(.7+.3*n),0.,1.8);
  float fib = max(a.g, b.g*.85);
  e += ((a.a-.5)*.5+(b.r-.5)*.95+(b.a-.5)*1.15)*uP1.x*(.55+.45*wet);
  float e0 = e;
  e += uP1.y*(fib*1.25+f.g*.5+(a.b-.5)*.9-.12)*wet*.72;
  float px = 1./uV.x, w = max(px, uP1.z);
  float cov = smoothstep(-.5*w, .5*w, e);

  float x = max(e,0.), rw = .26+.13*hw;
  float ring = exp(-x*x/(rw*rw));
  float T = q*(1.+.5*(n-1.));
  T *= 1.+uP1.w*(ring-.5)*smoothstep(.7,2.4,hw);
  T *= exp(min(e0,0.)*.95);                                              // 繊維を伝って出た分は薄い
  T *= 1.+uP2.x*((a.b-.5)*1.+(b.a-.5)*.75+(.5-b.r)*.6+(.5-f.r)*.55+(f.a-.5)*.35);
  float rail = (1.-smoothstep(.2,.44,q))*smoothstep(2.6,5.,hw);          // 割れたペン先の二本線
  T *= 1.-rail*(1.-ring)*.8;
  float dry = uP2.y*(1.-smoothstep(.35,.9,q));                           // 紙の目を飛ぶかすれ
  cov *= 1.-min(dry*1.6,1.)*smoothstep(.54,.61,1.-(b.r*.5+f.r*.3+a.r*.2));
  T = max(T,0.);

  vec3 k = uK*pow(vec3(T)+1e-4, uG);
  vec3 ab = -log(1.-min(cov,.9995)*(1.-exp(-k)));
  float hc = smoothstep(-(.3+.75*uP2.w), .15, e)*uP2.w*.13*min(q,1.3);   // 先ににじむ薄い成分
  ab += uHaloK*hc*(1.-cov*.6);
  float sh = smoothstep(uSheen.x-.75,uSheen.y, T*(1.+.1*ring)*(.5+.95*a.b+.3*(b.a-.5)))*uSheen.z*uP2.z*cov;
  o0 = vec4(ab, cov*hw);
  o1 = vec4(uSheenCol*sh, sh);
  float xi = clamp(x/hw,0.,1.), dome = sqrt(max(1.-(1.-xi)*(1.-xi),0.));
  o2 = vec4(max(cov*dome*(.35+.65*min(T,1.6))-uAge,0.), uSheen.w*cov*smoothstep(.25,1.1,T), 0., 0.);
}`;

export const FLAT_FS = HEAD + `uniform vec4 uC; layout(location=0) out vec4 o; void main(){ o=uC; }`;

// ---------- 紙＋インク＋光 → 画面
export const COMP_FS = HEAD + `
uniform sampler2D uP0,uP1,uW,uL0,uL1,uLW,uPaper;
uniform vec3 uV;      // いまの見え方（px/紙, 左上x, 左上y）
uniform vec3 uB;      // 下絵を描いたときの見え方
uniform vec2 uRes; uniform float uFlip, uLive, uClear, uRule, uGap, uBright;
uniform vec3 uPaperCol, uRuleCol, uLameCol; uniform vec4 uPp; // grain,bump,fiber,-
uniform vec2 uTilt; uniform vec4 uTile; // 分割書き出しのときの位置と全体の大きさ
out vec4 o;
float ln(float d, float w, float px){ return 1.-smoothstep(w*.5-px*.5, w*.5+px*.5, abs(d)); }
float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float per(float v, float g){ return (fract(v/g+.5)-.5)*g; }
void main(){
  vec2 fc = gl_FragCoord.xy; if(uFlip>.5) fc.y = uRes.y-fc.y;
  vec2 pg = fc/uV.x + uV.yz; float px = 1./uV.x;
  vec2 bp = (pg-uB.yz)*uB.x; vec2 uv = bp/uRes;
  float inb = step(0.,uv.x)*step(0.,uv.y)*step(uv.x,1.)*step(uv.y,1.);
  vec2 t = 1./uRes;
  vec4 p0 = texture(uP0,uv)*inb, p1 = texture(uP1,uv)*inb; vec4 wt = texture(uW,uv)*inb;
  vec2 g = vec2(texture(uW,uv+vec2(t.x,0)).r-texture(uW,uv-vec2(t.x,0)).r, texture(uW,uv+vec2(0,t.y)).r-texture(uW,uv-vec2(0,t.y)).r)*inb;
  if(uLive>.5){
    p0 += texture(uL0,uv); p1 += texture(uL1,uv); wt += texture(uLW,uv);
    g += vec2(texture(uLW,uv+vec2(t.x,0)).r-texture(uLW,uv-vec2(t.x,0)).r, texture(uLW,uv+vec2(0,t.y)).r-texture(uLW,uv-vec2(0,t.y)).r);
  }
  float w = wt.r;
  // 紙
  vec4 a = texture(uPaper, pg/512.), b = texture(uPaper, pg/119.+.31);
  vec2 d = vec2(.5,.62)*max(.8,px);
  float h = a.r*.45+b.r*.55, h2 = texture(uPaper,(pg+d)/512.).r*.45+texture(uPaper,(pg+d)/119.+.31).r*.55;
  float rel = (h-h2);
  vec3 paper = uPaperCol*(1.+(h-.5)*uPp.x*1.6+(a.b-.5)*uPp.x*.7+rel*uPp.y*6.);
  float fb = smoothstep(.2,.9,a.g); paper *= 1.-uPp.z*(fb-.35*smoothstep(.35,1.,b.g))*vec3(.8,1.,1.35);
  vec2 sc = (fc+uTile.xy)/uTile.zw;
  vec2 lp = vec2(.42,.36)+uTilt*.5, lq = (sc-lp)*vec2(uTile.z/uTile.w,1.);   // 光の当たる所
  float beam = exp(-dot(lq,lq)*1.6), tl = length(uTilt);
  paper *= uBright*(1.-.018*smoothstep(.2,1.5,dot(sc,vec2(.8,.9))));
  paper *= 1.+(beam-.62)*.10*min(tl*1.5,1.);
  // 罫
  float r = 0.; float lw = max(.9, px*.9);
  if(uRule>.5){
    float G=uGap;
    if(uRule<1.5) r = ln(per(pg.y,G),lw,px);
    else if(uRule<2.5) r = ln(per(pg.x,G),lw,px);
    else if(uRule<3.5) r = max(ln(per(pg.y,G),lw*.85,px),ln(per(pg.x,G),lw*.85,px))*.75;
    else if(uRule<4.5){ float dd=length(vec2(per(pg.x,G),per(pg.y,G))); r = 1.-smoothstep(1.2-px*.5,1.2+px*.5,dd); }
    else { // 原稿用紙：縦書き。行のあいだにルビの帯
      float C=G, gap=G*.3, P=C+gap; float xx=mod(pg.x,P);
      float v = max(ln(xx-gap*.5,lw,px), ln(xx-gap*.5-C,lw,px));
      float inx = step(gap*.5,xx)*step(xx,gap*.5+C);
      r = max(v, ln(per(pg.y,C),lw,px)*inx);
    }
    paper *= mix(vec3(1.), uRuleCol, r);
  }
  // インク（吸光）。濡れているあいだは濃く見える
  float wv = smoothstep(0.02,.5,w);
  vec3 tr = exp(-p0.rgb*(1.+.16*wv));
  vec3 c = paper*tr;
  // 乾いた濃い所の照り
  // 正面からは濃い溜まりにだけ、傾けて光を受けると薄い所まで照りが出る
  float am = pow(clamp(p1.a*1.15,0.,1.), mix(2.1,.75,clamp(tl*beam*1.7,0.,1.)))*(1.-.92*wv)*(.75+.45*beam+.5*tl*beam);
  am = clamp(am,0.,.95); vec3 sc3 = p1.rgb/max(p1.a,1e-4);
  c = mix(c, sc3*(.5+.6*beam+1.1*tl*beam)*(.85+.3*h), am);
  // ラメ
  if(wt.g>.003){
    for(int i=0;i<2;i++){
      float cs = i==0 ? .95 : 1.7; vec2 cp = pg/cs+float(i)*7.3; vec2 id=floor(cp); float r0=h21(id), r1=h21(id+17.3), r2=h21(id+41.7);
      vec2 ce = vec2(.3+.4*r1,.3+.4*r2); float rr = length((cp-ce-id)*cs);
      float sz = (.12+.2*r0*r0)*(i==0?1.:1.5);
      float m = 1.-smoothstep(sz-px*.5,sz+px*.5,rr); m *= min(1., sz*sz*9.*uV.x*uV.x+.2);
      float gl = pow(.5+.5*sin(6.283*r1+dot(uTilt,vec2(cos(r2*6.283),sin(r2*6.283)))*16.+sc.x*5.*r2),10.);
      c += uLameCol*m*step(.62,r0)*(.07+1.3*gl)*min(wt.g,1.)*(1.-.5*wv);
    }
  }
  // 濡れたインクの表面に映る窓
  if(w>.01){
    vec3 N = normalize(vec3(-g*uB.x*.42, 1.));
    vec3 R = vec3(2.*N.z*N.xy, 2.*N.z*N.z-1.);
    vec2 k = (R.xy-vec2(-.5,-.56)-uTilt*.5);
    vec2 bx = smoothstep(vec2(.30,.26),vec2(.12,.10),abs(k));
    float win = bx.x*bx.y*(1.-.6*(1.-smoothstep(.012,.04,abs(k.x))));
    float sky = smoothstep(-.2,1.,-R.y)*.10;
    float f = .06+.94*pow(1.-max(N.z,0.),5.);
    float th = smoothstep(1.5,6.,p0.a*uB.x);                              // 細い線では粒になるだけなので出さない
    c += (win*.62+sky*f*3.)*smoothstep(.03,.3,w)*th;
  }
  if(uClear>.5){ // 透過書き出し：紙を抜いてインクだけ
    vec3 q0 = clamp(c/max(paper,vec3(.02)),0.,1.); float al = 1.-min(q0.r,min(q0.g,q0.b));
    vec3 ic = al>.002 ? clamp((q0-(1.-al))/al,0.,1.) : vec3(0.);
    ic = mix(ic*12.92, 1.055*pow(max(ic,1e-5),vec3(1./2.4))-.055, step(.0031308,ic));
    o = vec4(ic, al); return;
  }
  c = clamp(c,0.,1.);
  c = mix(c*12.92, 1.055*pow(max(c,1e-5),vec3(1./2.4))-.055, step(.0031308,c));
  c += (h21(fc+.5)-.5)/255.;
  o = vec4(c,1.);
}`;
