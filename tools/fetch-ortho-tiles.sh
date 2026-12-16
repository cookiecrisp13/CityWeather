#!/bin/bash
# Downloads Arlington's 2024 3-inch aerial photo for the bbox in tools/bbox.json as:
#  - public/data/ortho/overview.jpg : one low-detail image of the whole area
#  - public/data/ortho/t_<i>_<j>.jpg : sharp tiles on a 0.004° x 0.003° grid (~350 m), ~23 cm per pixel.
#    Note: the server keeps pixels square in degrees, so each image really spans 0.004° x 0.00383° around
#    its cell's center; tools/build-full.mjs accounts for that.
# AREA=tj: tiles for tools/bbox-tj.json on the SAME grid as the main map (so shared tiles are reused;
#   new ones may get negative indexes), skipping cells outside its circle; overview → overview-tj.jpg.
set -e
cd "$(dirname "$0")/.."
SUF=${AREA:+-$AREA}
read W E S N < <(node -e "const b=require('./tools/bbox$SUF.json');console.log(b.w,b.e,b.s,b.n)")
read W0 S0 < <(node -e 'const b=require("./tools/bbox.json");console.log(b.w,b.s)')
U=https://arlgis.arlingtonva.us/arcgis/rest/services/Imagery/Arlington_2024_3in_Ortho/ImageServer/exportImage
OUT=public/data/ortho; mkdir -p $OUT
get() { # bbox w h file
  local href; href=$(curl -sf "$U?bbox=$1&bboxSR=4326&imageSR=4326&size=$2,$3&format=jpg&compressionQuality=$5&f=pjson" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).href))')
  curl -sf "$href" -o "$4"
}
if [ -n "$AREA" ]; then [ -s $OUT/overview$SUF.jpg ] || get "$W,$S,$E,$N" 2048 $(node -e "console.log(Math.round(2048*($N-($S))/($E-($W))))") $OUT/overview$SUF.jpg 80
else [ -s $OUT/overview.jpg ] || get "$W,$S,$E,$N" 4096 2472 $OUT/overview.jpg 80; fi
I0=$(node -e "console.log(Math.round(($W-($W0))/0.004))"); J0=$(node -e "console.log(Math.round(($S-($S0))/0.003))")
NX=$(node -e "console.log(Math.ceil(($E-($W))/0.004-1e-9))"); NY=$(node -e "console.log(Math.ceil(($N-($S))/0.003-1e-9))")
echo "tiles $NX x $NY from $I0,$J0"
for ((i=I0;i<I0+NX;i++)); do for ((j=J0;j<J0+NY;j++)); do
  f=$OUT/t_${i}_${j}.jpg; [ -s $f ] && continue
  if [ -n "$AREA" ]; then # skip cells that don't touch the circle
    node -e "const b=require('./tools/bbox$SUF.json').circle,w=$W0+$i*0.004,s=$S0+$j*0.003,k=Math.cos(b.lat*Math.PI/180)*111320;
      const dx=Math.max(w-b.lon,0,b.lon-w-0.004)*k,dy=Math.max(s-b.lat,0,b.lat-s-0.003)*110540;process.exit(Math.hypot(dx,dy)>b.r?1:0)" || continue
  fi
  b=$(node -e "const w=$W0+$i*0.004,s=$S0+$j*0.003;console.log([w,s,w+0.004,s+0.003].map(v=>v.toFixed(6)).join(','))")
  get "$b" 1536 1472 $f 70 || { echo "failed $i $j"; rm -f $f; }
done; done
[ -n "$AREA" ] || echo "$NX $NY" > $OUT/grid.txt
du -sh $OUT
