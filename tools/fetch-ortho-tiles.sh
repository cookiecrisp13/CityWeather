#!/bin/bash
# Downloads Arlington's 2024 3-inch aerial photo for the bbox in tools/bbox.json as:
#  - public/data/ortho/overview.jpg : one low-detail image of the whole area
#  - public/data/ortho/t_<i>_<j>.jpg : sharp tiles on a 0.004° x 0.003° grid (~350 m), ~23 cm per pixel.
#    Note: the server keeps pixels square in degrees, so each image really spans 0.004° x 0.00383° around
#    its cell's center; tools/build-full.mjs accounts for that.
set -e
cd "$(dirname "$0")/.."
read W E S N < <(node -e 'const b=require("./tools/bbox.json");console.log(b.w,b.e,b.s,b.n)')
U=https://arlgis.arlingtonva.us/arcgis/rest/services/Imagery/Arlington_2024_3in_Ortho/ImageServer/exportImage
OUT=public/data/ortho; mkdir -p $OUT
get() { # bbox w h file
  local href; href=$(curl -sf "$U?bbox=$1&bboxSR=4326&imageSR=4326&size=$2,$3&format=jpg&compressionQuality=$5&f=pjson" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).href))')
  curl -sf "$href" -o "$4"
}
[ -s $OUT/overview.jpg ] || get "$W,$S,$E,$N" 4096 2472 $OUT/overview.jpg 80
NX=$(node -e "console.log(Math.ceil(($E-($W))/0.004))"); NY=$(node -e "console.log(Math.ceil(($N-($S))/0.003))")
echo "tiles $NX x $NY"
for ((i=0;i<NX;i++)); do for ((j=0;j<NY;j++)); do
  f=$OUT/t_${i}_${j}.jpg; [ -s $f ] && continue
  b=$(node -e "const w=$W+$i*0.004,s=$S+$j*0.003;console.log([w,s,w+0.004,s+0.003].map(v=>v.toFixed(6)).join(','))")
  get "$b" 1536 1472 $f 70 || { echo "failed $i $j"; rm -f $f; }
done; done
echo "$NX $NY" > $OUT/grid.txt
du -sh $OUT
