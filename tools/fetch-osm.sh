#!/bin/bash
# Downloads raw OpenStreetMap data for the bbox in tools/bbox.json, in small tiles
# (the official API caps each request at 50k nodes). Output: data/tiles/*.xml
# AREA=tj uses tools/bbox-tj.json (the 1-mile Thomas Jefferson view) and writes data/tiles-tj/
cd "$(dirname "$0")/.."
SUF=${AREA:+-$AREA}
read W E S N < <(node -e "const b=require('./tools/bbox$SUF.json');console.log(b.w,b.e,b.s,b.n)")
if [ -n "$AREA" ]; then NX=4; NY=3; else NX=10; NY=5; fi
T=data/tiles$SUF; mkdir -p $T
for ((i=0;i<NX;i++)); do for ((j=0;j<NY;j++)); do
  f=$T/t_${i}_${j}.xml; [ -s $f ] && continue
  bbox=$(node -e "const [w,e,s,n,i,j]=[$W,$E,$S,$N,$i,$j];const f=x=>x.toFixed(5);console.log([w+(e-w)*i/$NX,s+(n-s)*j/$NY,w+(e-w)*(i+1)/$NX,s+(n-s)*(j+1)/$NY].map(f).join(','))")
  code=$(curl -sS "https://api.openstreetmap.org/api/0.6/map?bbox=$bbox" -o $f -w "%{http_code}")
  echo "$i $j $code"; [ "$code" = 200 ] || rm -f $f; sleep 1
done; done
