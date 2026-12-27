from exp import *
Q=defaultdict(list)
for r in R:
    if r['pa']>0: Q[r['w'],r['t']].append(r)
top={k:max(v,key=lambda r:r['pa']) for k,v in Q.items()}
teams=sorted({r['t'] for r in R})
# continuity
same=tot=0
for t in teams:
    seq=[top[w,t]['p'].split('|')[1] for w in range(1,11)]
    print(t,seq)
    for w in range(1,10): tot+=1; same+=seq[w]==seq[w-1]
print('last week lead QB leads again',same,tot)
print('games with 2+ QBs throwing 5+',sum(sum(r['pa']>=5 for r in v)>1 for v in Q.values()),len(Q))
act={(r['w'],r['p']):r['y'] for r in R}
def ev(sel=None):
    a=[];b=[];c=[]
    for w in range(2,11):
        role,pr,_=priors(w,'pos','naive'); base=pr[('QB',0)]
        s1=[x['y'] for k,x in top.items() if k[0]<w]; m1=np.mean(s1)
        for t in teams:
            st=top[w,t]['p']
            cand={p for p in HC[w] if TEAM[p]==t and (POS[p]=='QB' or p==st)}|{st}
            for p in cand:
                h=HC[w].get(p,[]); d=DV[w](OPP[w,t],'QB'); y=act.get((w,p),0)
                if h:
                    m,ws=wmean(h,w,lambda x:x['y']); mu=(ws*m+2*base)/(ws+2)
                    miss=w-1-max(x['w'] for x in h); pa=1 if miss==0 else .35 if miss==1 else .1
                    own=[x for x in h if top[x['w'],t]['p']==p]
                else: mu=np.quantile([np.mean([x['y'] for x in HC[w][q]]) for q in HC[w] if POS[q]=='QB'],.25); pa=.5; own=[]
                live=mu*pa*d
                if own: m,ws=wmean(own,w,lambda x:x['y']); k=(ws*m+2*m1)/(ws+2)
                else: k=m1
                known=k*d if p==st else 0.3
                a.append(abs(live-y));b.append(abs(known-y));c.append((p==st,bool(top[w-1,t]['p']!=st)))
    a,b,c=np.array(a),np.array(b),np.array(c)
    for n,i in(('all QBs incl. not playing',np.ones(len(a),bool)),('starters',c[:,0]),('weeks the starter changed',c[:,1]),('unchanged',~c[:,1])): print(n,i.sum(),'live %.2f known starter %.2f'%(a[i].mean(),b[i].mean()))
ev()
print('--- automatic rule: last game\'s lead QB = starter')
def ev2(pstay,cv=None):
    rows=[]
    for w in range(2,11):
        role,pr,_=priors(w,'pos','naive'); base=pr[('QB',0)]
        # everything below from earlier weeks only
        s1=[x['y'] for k,x in top.items() if k[0]<w]; m1=np.mean(s1)
        for t in teams:
            st=top[w,t]['p']; lead=top[w-1,t]['p']; d=DV[w](OPP[w,t],'QB')
            cand={p for p in HC[w] if TEAM[p]==t and POS[p]=='QB'}|{lead}
            others=[p for p in cand if p!=lead]
            for p in cand|{st}:
                h=HC[w].get(p,[]); y=act.get((w,p),0)
                own=[x for x in h if top[x['w'],t]['p']==p]
                if h:
                    m,ws=wmean(h,w,lambda x:x['y']); miss=w-1-max(x['w'] for x in h); live=(ws*m+2*base)/(ws+2)*(1 if miss==0 else .35 if miss==1 else .1)*d
                else: live=np.quantile([np.mean([x['y'] for x in HC[w][q]]) for q in HC[w] if POS[q]=='QB'],.25)*.5*d
                if own: m,ws=wmean(own,w,lambda x:x['y']); k=(ws*m+2*m1)/(ws+2)
                else: k=m1
                pp=pstay if p==lead else (1-pstay)/max(2,len(others)+1)
                rows.append((live,k*pp*d,y,w,p==lead))
    return np.array(rows,float)
for q in(.7,.8,.9,1):
    x=ev2(q); e=abs(x[:,0]-x[:,2]); f=abs(x[:,1]-x[:,2]); L=x[:,4]==1
    rng=np.random.default_rng(0); D=(f-e); b=[D[rng.integers(0,len(D),len(D))].mean() for _ in range(3000)]
    print(q,len(x),'live %.2f rule %.2f'%(e.mean(),f.mean()),'CI',np.percentile(b,[2.5,97.5]).round(2),'rmse %.2f %.2f'%((e**2).mean()**.5,(f**2).mean()**.5),'| last lead: %.2f %.2f'%(e[L].mean(),f[L].mean()),'| others: %.2f %.2f'%(e[~L].mean(),f[~L].mean()),'weeks better',sum(f[x[:,3]==w].mean()<e[x[:,3]==w].mean() for w in range(2,11)))
