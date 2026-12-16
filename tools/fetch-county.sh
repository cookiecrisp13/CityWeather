#!/bin/bash
# Downloads Arlington County open GIS data + 2024 3-inch aerial photo for a small area.
# usage: tools/fetch-county.sh <name> <west> <south> <east> <north>
set -e
cd "$(dirname "$0")/.."
NAME=$1; B="$2,$3,$4,$5"; OUT=data/county/$NAME; mkdir -p $OUT public/data
U=https://arlgis.arlingtonva.us/arcgis/rest/services
Q="geometry=$B&geometryType=esriGeometryEnvelope&inSR=4326&outSR=4326&spatialRel=esriSpatialRelIntersects&outFields=*&f=geojson&where=1%3D1&resultRecordCount=2000"
for L in od_Building_Height_Polygons od_DPR_Tree_Points od_Tree_Canopy_2023_Polygons od_Street_Light_Points; do
  : > $OUT/$L.ndjson
  off=0
  while :; do
    curl -sf "$U/Open_Data/$L/MapServer/0/query?$Q&resultOffset=$off" -o $OUT/page.json
    n=$(node -e "const d=require('./$OUT/page.json');for(const f of d.features)console.log(JSON.stringify(f));" | tee -a $OUT/$L.ndjson | wc -l)
    echo "$L offset $off: $n"
    [ "$n" -lt 2000 ] && break; off=$((off+2000))
  done
done
rm -f $OUT/page.json
[ -n "$NO_ORTHO" ] && exit 0  # the tiled photo comes from tools/fetch-ortho-tiles.sh instead
curl -sf "$U/Imagery/Arlington_2024_3in_Ortho/ImageServer/exportImage?bbox=$B&bboxSR=4326&imageSR=4326&size=4000,4000&format=jpg&compressionQuality=75&f=pjson" -o $OUT/ortho.json
curl -sf "$(node -e "console.log(require('./$OUT/ortho.json').href)")" -o public/data/$NAME-ortho.jpg
echo "ortho $(stat -c%s public/data/$NAME-ortho.jpg) bytes"
