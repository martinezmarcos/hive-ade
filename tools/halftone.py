"""Cuts a sculpture out of its studio photo and prints it as round dots on nothing.
usage: halftone.py photo out-prefix"""
import sys, cv2, numpy as np
photo, out = sys.argv[1:3]
H, CELL = 1400, 18
im = cv2.imread(photo); s = 1000/im.shape[0]
im = cv2.resize(im, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
h, w = im.shape[:2]
m = np.zeros((h,w),np.uint8); mx,my=int(w*.06),int(h*.05)
cv2.setRNGSeed(1)
cv2.grabCut(im,m,(mx,my,w-2*mx,h-2*my),np.zeros((1,65)),np.zeros((1,65)),8,cv2.GC_INIT_WITH_RECT)
fg=((m==1)|(m==3)).astype(np.uint8)
n,l,st,_=cv2.connectedComponentsWithStats(fg)
fg=(l==1+np.argmax(st[1:,4])).astype(np.uint8)
fg=cv2.morphologyEx(fg,cv2.MORPH_OPEN,np.ones((5,5),np.uint8))
g=cv2.cvtColor(im,cv2.COLOR_BGR2GRAY)
g=cv2.createCLAHE(2.2,(6,6)).apply(g).astype(np.float32)
lo,hi=np.percentile(g[fg>0],[3,97]); t=np.clip((g-lo)/(hi-lo),0,1)
y,x=np.where(fg>0); y0,y1,x0,x1=y.min(),y.max()+1,x.min(),x.max()+1
t,fg=t[y0:y1,x0:x1],fg[y0:y1,x0:x1]
k=H/t.shape[0]; W=int(t.shape[1]*k)
t=cv2.resize(t,(W,H),interpolation=cv2.INTER_CUBIC); fg=cv2.resize(fg.astype(np.float32),(W,H))
t=cv2.GaussianBlur(t,(0,0),CELL*.3)
pad=CELL
for name,tone in (('dark',t),('light',1-t)):
    S=4; a=np.zeros(((H+2*pad)*S//2,(W+2*pad)*S//2),np.uint8); q=S/2
    c=CELL*2**-.5
    for j in range(int(H/c)+1):
        for i in range(int(W/c)+1):
            if (i+j)%2: continue
            px,py=i*c,j*c; yy,xx=min(int(py),H-1),min(int(px),W-1)
            if fg[yy,xx]<.5: continue
            v=.05+.95*np.clip(tone[yy,xx],0,1)**1.25
            r=CELL*.64*v**.5
            if r<1.3: continue
            cv2.circle(a,(int((px+pad)*q*16),int((py+pad)*q*16)),int(r*q*16),255,-1,cv2.LINE_AA,4)
    a=cv2.resize(a,(W+2*pad,H+2*pad),interpolation=cv2.INTER_AREA)
    a=(a//17)*17
    cv2.imwrite(f'{out}-{name}.webp',np.dstack([a*0+255]*3+[a]),[cv2.IMWRITE_WEBP_QUALITY,101])
