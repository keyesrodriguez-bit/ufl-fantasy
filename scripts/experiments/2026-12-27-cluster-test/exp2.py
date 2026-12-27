from exp import *
ids=np.unique(P); rng=np.random.default_rng(1); idx=[np.where(P==i)[0] for i in ids]
BS=[np.concatenate([idx[j] for j in rng.integers(0,len(ids),len(ids))]) for _ in range(2000)]
st=PPG>=6
def pairs(f): # start/sit: same week+pos, both 6+ PPG; how often higher projection really outscored
    ok=n=0
    for w in range(2,11):
        for pos in KM:
            i=np.where((W==w)&(PP==pos)&st)[0]
            for a in range(len(i)):
                for b in range(a+1,len(i)):
                    d=Y[i[a]]-Y[i[b]]; g=f[i[a]]-f[i[b]]
                    if d*g!=0: n+=1; ok+=d*g>0
    return ok/n,n
def rep(n,f,ref=BASE):
    e=abs(f-Y); d=e-abs(ref-Y); s=(f-Y)**2-(ref-Y)**2
    c=np.percentile([d[i].mean() for i in BS],[2.5,97.5]); q=np.percentile([s[i].mean() for i in BS],[2.5,97.5])
    pr=pairs(f)
    print(f"{n:34s} MAE {e.mean():.3f} [{c[0]:+.3f},{c[1]:+.3f}] rmse {np.sqrt(((f-Y)**2).mean()):.3f} dMSE {s.mean():+.2f} [{q[0]:+.2f},{q[1]:+.2f}] st {e[st].mean():.3f} QB {e[PP=='QB'].mean():.2f} RB {e[PP=='RB'].mean():.2f} REC {e[PP=='REC'].mean():.2f} startsit {pr[0]:.3f} n={pr[1]}")
rep('PPG',PPG);rep('LIVE',BASE)
rep('control: position, honest prior',run('pos','honest'));
rep('depth honest x2',run('depth','honest',2)); rep('depth naive x1',run('depth','naive')); rep('kmeans3 usage naive',run(('km',3,'u'),'naive')); rep('kmeans3 usage honest',run(('km',3,'u'),'honest'))
# actual in-game role = perfect depth chart
cap=dict(QB=2,RB=3,REC=5,K=1,DST=1); role={}
g=defaultdict(list)
for r in R: g[r['w'],r['t'],POS[r['p']]].append(r)
for (w,t,pos),l in g.items():
    for i,r in enumerate(sorted(l,key=lambda r:-use(r))): role[w,r['p']]=(pos,min(i+1,cap[pos]))
def oracle(kmul,pure=False):
    out=[]
    for r in T:
        w=r['w'];pos=POS[r['p']];rl=role[w,r['p']]
        v=[x['y'] for x in R if x['w']<w and role[x['w'],x['p']]==rl]
        b=np.mean(v) if v else 6
        m,ws=wmean(HC[w][r['p']],w,lambda x:x['y']);k=KM[pos]*kmul
        out.append((b if pure else (ws*m+k*b)/(ws+k))*DV[w](r['o'],pos))
    return np.array(out)
for k in(1,2,4): rep(f'PERFECT depth chart K x{k}',oracle(k))
rep('PERFECT depth chart PURE group',oracle(1,True))
# role stability & group spread
n=s=0
for (w,p),rl in role.items():
    if (w+1,p) in role and rl[0] in('QB','RB','REC') and rl[1]==1: n+=1; s+=role[w+1,p]==rl
print('lead role kept next game played',s/n,n)
for pos,c in cap.items():
    for i in range(1,c+1):
        v=[r['y'] for r in R if role[r['w'],r['p']]==(pos,i)]; print(pos,i,len(v),'avg %.1f sd %.1f'%(np.mean(v),np.std(v)), end=' ; ')
    v=[r['y'] for r in R if POS[r['p']]==pos]; print('| all avg %.1f sd %.1f'%(np.mean(v),np.std(v)))
