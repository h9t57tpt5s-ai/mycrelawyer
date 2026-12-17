#!/usr/bin/env python3
"""Stage random-sample batches of court opinions for in-session Opus subagents (2026-11-30).

Seeded random order (20261123) over Haiku-screened CRE opinions <=40K chars not yet read
by Opus or already staged. Writes subagent/in<N>/pNN/<id>.txt (14 packets of 20) plus a
MANIFEST.list per packet, and out<N>/ folders. Private research data (gitignored).

  python3 -I scripts/stage_opinion_batches.py OPINIONS_DIR first_batch n_batches [IDS.txt]

With IDS.txt (one opinion id a line), stages exactly those unread opinions, in
that order and at any length: used for the thin case types.

Cases from later snapshots (prepared-new*.jsonl.gz, screened yes by
scripts/screen_new_opinions.py) are staged first: they are the 2018+ book-scan
rulings the earlier set was missing. Ingest a batch once per prepared file.
"""
import json,gzip,sys,pathlib,random,collections,glob
O=pathlib.Path(sys.argv[1]); W=O/'subagent'; first=int(sys.argv[2]); n=int(sys.argv[3])
picked=pathlib.Path(sys.argv[4]).read_text().split() if len(sys.argv)>4 else None
done=set()
for p in O.glob('opus-set*.jsonl'):
    done|={json.loads(l)['id'] for l in open(p)}
for d in W.glob('in*'):
    done|={f.stem for f in d.glob('*/*.txt')}
cre={}
for l in open(O/'screen-haiku.jsonl'):
    r=json.loads(l); x=r.get('extraction')
    if x and x.get('is_commercial_real_estate') and not x.get('residential_or_consumer') and not x.get('debt_collection') and x.get('category')!='other' and r['id'] not in done:
        cre[r['id']]=1
new=set()
if (O/'screen-local.jsonl').exists():
    new={r['id'] for r in map(json.loads,open(O/'screen-local.jsonl')) if r['cre'] and r['id'] not in done}
texts={}
for p in [O/'prepared.jsonl.gz',*sorted(O.glob('prepared-new*.jsonl.gz'))]:
    with gzip.open(p,'rt') as f:
        for l in f:
            r=json.loads(l)
            if picked is not None:
                if r['id'] in picked and r['id'] not in done: texts[r['id']]=r
            elif (r['id'] in cre or r['id'] in new) and (len(r['text'])<=40000 or r.get('route','cre')!='cre'): texts[r['id']]=r
if picked is not None:
    ids=[i for i in dict.fromkeys(picked) if i in texts]
else:
    ids=sorted(texts); random.Random(20261123).shuffle(ids)
    ids.sort(key=lambda i: i not in new)  # stable: new cases first, seeded order kept within each group
print('remaining eligible',len(ids),'of which new',sum(i in new for i in ids))
lists={}
for k in range(n):
    b=first+k; pick=ids[k*280:(k+1)*280]
    (W/f'out{b}').mkdir(exist_ok=True)
    for i,id_ in enumerate(pick):
        p=f'p{(i%14)+1:02d}'; d=W/f'in{b}'/p; d.mkdir(parents=True,exist_ok=True)
        r=texts[id_]
        (d/f"{id_}.txt").write_text(f"OPINION ID: {r['id']}\nCOURT: {r.get('court_id','')}\nDATE FILED: {r.get('date_filed','')}\n\nOpinion text:\n\n{r['text']}")
        lists.setdefault(f'{b}/{p}',[]).append(f"{id_}.txt")
json.dump(lists,open(W/f'batch{first}-lists.json','w'))
for k,v in lists.items():
    b,pk=k.split('/'); (W/f'in{b}'/pk/'MANIFEST.list').write_text('\n'.join(v)+'\n')
for k in sorted(lists): print(k+': '+' '.join(lists[k]))
