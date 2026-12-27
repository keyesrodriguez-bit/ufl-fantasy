# Cluster / depth-role projection test, Dec 27 2026 (result: not shipped). Input /tmp/rows.txt = the 'row|' lines from the
# Projection backtest Action log on this branch: gh run view <id> --log | grep -oE 'row\|.*' > /tmp/rows.txt
import numpy as np, warnings, sys
from collections import defaultdict, Counter
from sklearn.cluster import KMeans
warnings.filterwarnings("ignore")
R=[]
for l in open('/tmp/rows.txt'):
    f=l.rstrip('\n').split('|')
    R.append(dict(w=int(f[2]),t=f[3],o=f[4],p=f[3]+'|'+f[5],g=f[6],y=float(f[7]),pa=float(f[8]),ra=float(f[9]),tg=float(f[10])))
gc=defaultdict(Counter)
for r in R: gc[r['p']][r['g']]+=1
POS={p:max(c.items(),key=lambda x:x[1])[0] for p,c in gc.items()}
TEAM={r['p']:r['t'] for r in R}
OPP={(r['w'],r['t']):r['o'] for r in R}
KM=dict(QB=2,RB=3,REC=3,K=4,DST=4); RC=.85
def hist(week):
    H=defaultdict(list)
    for r in R:
        if r['w']<week: H[r['p']].append(r)
    return H
HC={w:hist(w) for w in range(1,12)}
def wmean(h,week,key):
    asof=week; ws=[RC**(asof-r['w']-1) for r in h]
    return sum(a*key(r) for a,r in zip(ws,h))/sum(ws),sum(ws)
use=lambda r:(r['pa']*.45+r['ra']*.8+r['tg']*1.2)   # rough expected-point weight, only for ordering depth
def opp_usage(week,h): return wmean(h,week,use)[0]
def pg(week,h):  # usage per TEAM game (missed games pull down), last 3 team weeks
    return sum(use(r) for r in h if r['w']>=week-3)/min(3,week-1)
def depth(week):
    "role of every player with history, from games before `week`"
    H=HC[week]; T=defaultdict(list)
    for p,h in H.items(): T[(TEAM[p],POS[p])].append((-pg(week,h),-opp_usage(week,h),p))
    cap=dict(QB=2,RB=3,REC=5,K=1,DST=1); out={}
    for (t,pos),l in T.items():
        for i,(_,_,p) in enumerate(sorted(l)): out[p]=(pos,min(i+1,cap[pos]))
    return out
def km(week,k,feat):
    H=HC[week]; out={}
    for pos in KM:
        ps=[p for p in H if POS[p]==pos]
        if pos in('K','DST') or len(ps)<=k*2:
            for p in ps: out[p]=(pos,0)
            continue
        X=[]
        for p in ps:
            h=H[p]; f=[wmean(h,week,lambda r:r[c])[0] for c in('pa','ra','tg')]
            if 'y' in feat: f=[wmean(h,week,lambda r:r['y'])[0]]+(f if 'u' in feat else [])
            X.append(f)
        X=np.array(X); X=(X-X.mean(0))/(X.std(0)+1e-9)
        for p,l in zip(ps,KMeans(k,n_init=10,random_state=0).fit_predict(X)): out[p]=(pos,int(l))
    return out
def rolemap(week,kind):
    if kind=='pos': return {p:(POS[p],0) for p in HC[week]}
    if kind=='depth': return depth(week)
    return km(week,kind[1],kind[2])
MEMO={}
def rm(w,kind):
    if (w,kind) not in MEMO: MEMO[w,kind]=rolemap(w,kind)
    return MEMO[w,kind]
def priors(week,kind,how):
    "group average per role. naive = members' averages so far; honest = what role-holders scored AFTER being put in the role"
    H=HC[week]; role=rm(week,kind); pos_avg={}
    for pos in KM:
        a=[np.mean([r['y'] for r in h]) for p,h in H.items() if POS[p]==pos]; pos_avg[pos]=np.mean(a) if a else 6
    g=defaultdict(list)
    for p,rl in role.items(): g[rl].append(np.mean([r['y'] for r in H[p]]))
    naive={rl:np.mean(v) for rl,v in g.items()}
    if how=='naive': return role,naive,pos_avg
    s=defaultdict(list)
    for w in range(2,week):
        past=rm(w,kind)
        for r in R:
            if r['w']==w and r['p'] in past: s[past[r['p']]].append(r['y'])
    pr={rl:(sum(s[rl])+8*pos_avg[rl[0]])/(len(s[rl])+8) for rl in naive}
    return role,pr,pos_avg
def dvp(week):
    A=defaultdict(float);G=defaultdict(set)
    for r in R:
        if r['w']<week: k=(r['o'],POS[r['p']]);A[k]+=r['y'];G[k].add(r['w'])
    L={pos:sum(A[k] for k in A if k[1]==pos)/max(1,sum(len(G[k]) for k in A if k[1]==pos)) for pos in KM}
    def f(o,pos):
        k=(o,pos)
        if k not in A or not L[pos]: return 1
        n=len(G[k]); return min(1.25,max(.75,1+(A[k]/n/L[pos]-1)*n/(n+3)))
    return f
DV={w:dvp(w) for w in range(2,11)}
def run(kind,how='naive',kmul=1.0,pure=False):
    out=[]
    for week in range(2,11):
        if kind!='ppg': role,pr,_=priors(week,kind,how)
        H=HC[week]
        for r in R:
            if r['w']!=week or r['p'] not in H: continue
            h=H[r['p']]; pos=POS[r['p']]
            if kind=='ppg': out.append(np.mean([x['y'] for x in h])); continue
            m,ws=wmean(h,week,lambda x:x['y']); k=KM[pos]*kmul; b=pr[role[r['p']]]
            mu=b if pure else (ws*m+k*b)/(ws+k)
            out.append(mu*DV[week](r['o'],pos))
    return np.array(out)
T=[r for w in range(2,11) for r in R if r['w']==w and r['p'] in HC[w]]
Y=np.array([r['y'] for r in T]); W=np.array([r['w'] for r in T]); PP=np.array([POS[r['p']] for r in T]); P=np.array([r['p'] for r in T])
PPG=run('ppg'); BASE=run('pos')
if __name__=='__main__':
    ids=np.unique(P); rng=np.random.default_rng(1); idx=[np.where(P==i)[0] for i in ids]
    BS=[np.concatenate([idx[j] for j in rng.integers(0,len(ids),len(ids))]) for _ in range(2000)]
    sk=np.isin(PP,['QB','RB','REC']); st=PPG>=6
    def rep(n,f):
        e=abs(f-Y); b=abs(BASE-Y); d=e-b; ci=np.percentile([d[i].mean() for i in BS],[2.5,97.5])
        late=W>=5
        print(f"{n:38s} all {e.mean():.3f} rmse {np.sqrt(((f-Y)**2).mean()):.3f} | st6+ {e[st].mean():.3f} QB {e[PP=='QB'].mean():.2f} RB {e[PP=='RB'].mean():.2f} REC {e[PP=='REC'].mean():.2f} wk5+ {e[late].mean():.3f} | vs live {d.mean():+.3f} [{ci[0]:+.3f},{ci[1]:+.3f}] bias {(Y-f).mean():+.2f} r {np.corrcoef(f,Y)[0,1]:.3f} wkswon {sum(e[W==w].mean()<b[W==w].mean() for w in range(2,11))}/9")
    print(len(T))
    rep('PPG',PPG); rep('LIVE position avg',BASE)
    for how in('naive','honest'):
        for km_ in(1,2,4): rep(f'depth roles {how} K x{km_}',run('depth',how,km_))
        rep(f'depth PURE group avg {how}',run('depth',how,pure=True))
    for feat in('u','y','yu'):
        for k in(2,3,4,5):
            for how in('naive','honest'):
                rep(f'kmeans k={k} feat={feat} {how}',run(('km',k,feat),how))
            rep(f'kmeans k={k} feat={feat} honest Kx2',run(('km',k,feat),'honest',2))
            rep(f'kmeans k={k} feat={feat} PURE naive',run(('km',k,feat),'naive',pure=True))
    # noise floor
    S=defaultdict(list)
    for r in R:S[r['p']].append(r['y'])
    own=np.array([np.mean(S[p]) for p in P]); med=np.array([np.median(S[p]) for p in P]); print('hindsight season avg MAE',abs(own-Y).mean(),'st',abs(own-Y)[st].mean(),'median',abs(med-Y).mean())
