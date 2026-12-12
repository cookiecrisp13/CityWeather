#!/bin/bash
# Downloads raw OpenStreetMap data for the bbox in tools/bbox.json, in small tiles
# (the official API caps each request at 50k nodes). Output: data/tiles/*.xml
cd "$(dirname "$0")/.."
read W E S N < <(node -e 'const b=require("./tools/bbox.json");console.log(b.w,b.e,b.s,b.n)')
NX=10; NY=5; mkdir -p data/tiles
for ((i=0;i<NX;i++)); do for ((j=0;j<NY;j++)); do
  f=data/tiles/t_${i}_${j}.xml; [ -s $f ] && continue
  bbox=$(node -e "const [w,e,s,n,i,j]=[$W,$E,$S,$N,$i,$j];const f=x=>x.toFixed(5);console.log([w+(e-w)*i/$NX,s+(n-s)*j/$NY,w+(e-w)*(i+1)/$NX,s+(n-s)*(j+1)/$NY].map(f).join(','))")
  code=$(curl -sS "https://api.openstreetmap.org/api/0.6/map?bbox=$bbox" -o $f -w "%{http_code}")
  echo "$i $j $code"; [ "$code" = 200 ] || rm -f $f; sleep 1
done; done
