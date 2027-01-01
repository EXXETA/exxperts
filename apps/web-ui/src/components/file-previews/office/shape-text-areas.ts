// Where text may stand inside each of Office's own shapes, as formulas over the shape's width and height. They are those
// of the shape definitions that come with the Office file format's standard (ECMA-376, presetShapeDefinitions.xml), cut
// down to what the text area needs. A shape that isn't listed gives its text the whole box.
//
// One shape a line: name | its adjustments with their usual values | formulas in order | left top right bottom

/** One of the sides, in the units of the width and height it was asked with. */
export type TextArea = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };

const SHAPES = `
ellipse||idx cos wd2 2700000;idy sin hd2 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
round1Rect|adj 16667|a pin 0 adj 50000;dx1 */ ss a 100000;idx */ dx1 29289 100000;ir +- r 0 idx|l t ir b
round2DiagRect|adj1 16667;adj2 0|a1 pin 0 adj1 50000;a2 pin 0 adj2 50000;x1 */ ss a1 100000;a */ ss a2 100000;dx1 */ x1 29289 100000;dx2 */ a 29289 100000;d +- dx1 0 dx2;dx ?: d dx1 dx2;ir +- r 0 dx;ib +- b 0 dx|dx dx ir ib
round2SameRect|adj1 16667;adj2 0|a1 pin 0 adj1 50000;a2 pin 0 adj2 50000;tx1 */ ss a1 100000;bx1 */ ss a2 100000;d +- tx1 0 bx1;tdx */ tx1 29289 100000;bdx */ bx1 29289 100000;il ?: d tdx bdx;ir +- r 0 il;ib +- b 0 bdx|il tdx ir ib
roundRect|adj 16667|a pin 0 adj 50000;x1 */ ss a 100000;il */ x1 29289 100000;ir +- r 0 il;ib +- b 0 il|il il ir ib
arc|adj1 16200000;adj2 0|stAng pin 0 adj1 21599999;enAng pin 0 adj2 21599999;sw11 +- enAng 0 stAng;sw12 +- sw11 21600000 0;swAng ?: sw11 sw11 sw12;wt1 sin wd2 stAng;ht1 cos hd2 stAng;dx1 cat2 wd2 ht1 wt1;dy1 sat2 hd2 ht1 wt1;wt2 sin wd2 enAng;ht2 cos hd2 enAng;dx2 cat2 wd2 ht2 wt2;dy2 sat2 hd2 ht2 wt2;x1 +- hc dx1 0;y1 +- vc dy1 0;x2 +- hc dx2 0;y2 +- vc dy2 0;sw0 +- 21600000 0 stAng;da1 +- swAng 0 sw0;g1 max x1 x2;ir ?: da1 r g1;sw1 +- cd4 0 stAng;sw2 +- 27000000 0 stAng;sw3 ?: sw1 sw1 sw2;da2 +- swAng 0 sw3;g5 max y1 y2;ib ?: da2 b g5;sw4 +- cd2 0 stAng;sw5 +- 32400000 0 stAng;sw6 ?: sw4 sw4 sw5;da3 +- swAng 0 sw6;g9 min x1 x2;il ?: da3 l g9;sw7 +- 3cd4 0 stAng;sw8 +- 37800000 0 stAng;sw9 ?: sw7 sw7 sw8;da4 +- swAng 0 sw9;g13 min y1 y2;it ?: da4 t g13|il it ir ib
bentUpArrow|adj1 25000;adj2 25000|a1 pin 0 adj1 50000;a2 pin 0 adj2 50000;dx3 */ ss a2 100000;x3 +- r 0 dx3;dx2 */ ss a1 200000;x4 +- x3 dx2 0;dy2 */ ss a1 100000;y2 +- b 0 dy2|l y2 x4 b
bevel|adj 12500|a pin 0 adj 50000;x1 */ ss a 100000;x2 +- r 0 x1;y2 +- b 0 x1|x1 x1 x2 y2
blockArc|adj1 10800000;adj2 0;adj3 25000|stAng pin 0 adj1 21599999;istAng pin 0 adj2 21599999;a3 pin 0 adj3 50000;sw11 +- istAng 0 stAng;sw12 +- sw11 21600000 0;swAng ?: sw11 sw11 sw12;wt1 sin wd2 stAng;ht1 cos hd2 stAng;wt3 sin wd2 istAng;ht3 cos hd2 istAng;dx1 cat2 wd2 ht1 wt1;dy1 sat2 hd2 ht1 wt1;dx3 cat2 wd2 ht3 wt3;dy3 sat2 hd2 ht3 wt3;x1 +- hc dx1 0;y1 +- vc dy1 0;x3 +- hc dx3 0;y3 +- vc dy3 0;dr */ ss a3 100000;iwd2 +- wd2 0 dr;ihd2 +- hd2 0 dr;wt2 sin iwd2 istAng;ht2 cos ihd2 istAng;wt4 sin iwd2 stAng;ht4 cos ihd2 stAng;dx2 cat2 iwd2 ht2 wt2;dy2 sat2 ihd2 ht2 wt2;dx4 cat2 iwd2 ht4 wt4;dy4 sat2 ihd2 ht4 wt4;x2 +- hc dx2 0;y2 +- vc dy2 0;x4 +- hc dx4 0;y4 +- vc dy4 0;sw0 +- 21600000 0 stAng;da1 +- swAng 0 sw0;g1 max x1 x2;g2 max x3 x4;g3 max g1 g2;ir ?: da1 r g3;sw1 +- cd4 0 stAng;sw2 +- 27000000 0 stAng;sw3 ?: sw1 sw1 sw2;da2 +- swAng 0 sw3;g5 max y1 y2;g6 max y3 y4;g7 max g5 g6;ib ?: da2 b g7;sw4 +- cd2 0 stAng;sw5 +- 32400000 0 stAng;sw6 ?: sw4 sw4 sw5;da3 +- swAng 0 sw6;g9 min x1 x2;g10 min x3 x4;g11 min g9 g10;il ?: da3 l g11;sw7 +- 3cd4 0 stAng;sw8 +- 37800000 0 stAng;sw9 ?: sw7 sw7 sw8;da4 +- swAng 0 sw9;g13 min y1 y2;g14 min y3 y4;g15 min g13 g14;it ?: da4 t g15|il it ir ib
bracePair|adj 8333|a pin 0 adj 25000;x1 */ ss a 100000;it */ x1 29289 100000;il +- x1 it 0;ir +- r 0 il;ib +- b 0 it|il il ir ib
bracketPair|adj 16667|a pin 0 adj 50000;x1 */ ss a 100000;il */ x1 29289 100000;ir +- r 0 il;ib +- b 0 il|il il ir ib
can|adj 25000|maxAdj */ 50000 h ss;a pin 0 adj maxAdj;y1 */ ss a 200000;y2 +- y1 y1 0;y3 +- b 0 y1|l y2 r y3
chevron|adj 50000|maxAdj */ 100000 w ss;a pin 0 adj maxAdj;x1 */ ss a 100000;x2 +- r 0 x1;dx +- x2 0 x1;il ?: dx x1 l;ir ?: dx x2 r|il t ir b
chord||idx cos wd2 2700000;idy sin hd2 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
circularArrow|adj1 12500;adj5 12500|a5 pin 0 adj5 25000;maxAdj1 */ a5 2 1;a1 pin 0 adj1 maxAdj1;th */ ss a1 100000;thh */ ss a5 100000;th2 */ th 1 2;rw1 +- wd2 th2 thh;rh1 +- hd2 th2 thh;idx cos rw1 2700000;idy sin rh1 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
cloud||il */ w 2977 21600;it */ h 3262 21600;ir */ w 17087 21600;ib */ h 17337 21600|il it ir ib
cloudCallout||il */ w 2977 21600;it */ h 3262 21600;ir */ w 17087 21600;ib */ h 17337 21600|il it ir ib
corner|adj1 50000;adj2 50000|maxAdj1 */ 100000 h ss;maxAdj2 */ 100000 w ss;a1 pin 0 adj1 maxAdj1;a2 pin 0 adj2 maxAdj2;x1 */ ss a2 100000;dy1 */ ss a1 100000;y1 +- b 0 dy1;d +- w 0 h;it ?: d y1 t;ir ?: d r x1|l it ir b
cornerTabs||md mod w h 0;dx */ 1 md 20;y1 +- 0 b dx;x1 +- 0 r dx|dx dx x1 y1
cube|adj 25000|a pin 0 adj 100000;y1 */ ss a 100000;x4 +- r 0 y1|l y1 x4 b
decagon|vf 105146|shd2 */ hd2 vf 100000;dx1 cos wd2 2160000;x1 +- hc 0 dx1;x4 +- hc dx1 0;dy2 sin shd2 2160000;y2 +- vc 0 dy2;y3 +- vc dy2 0|x1 y2 x4 y3
diagStripe|adj 50000|a pin 0 adj 100000;x2 */ w a 100000;x3 +/ x2 r 2;y2 */ h a 100000;y3 +/ y2 b 2|l t x3 y3
diamond||ir */ w 3 4;ib */ h 3 4|wd4 hd4 ir ib
dodecagon||x1 */ w 2894 21600;x4 */ w 18706 21600;y1 */ h 2894 21600;y4 */ h 18706 21600|x1 y1 x4 y4
donut||idx cos wd2 2700000;idy sin hd2 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
doubleWave|adj1 6250;adj2 0|a1 pin 0 adj1 12500;a2 pin -10000 adj2 10000;of2 */ w a2 50000;dx2 ?: of2 0 of2;x2 +- l 0 dx2;dx8 ?: of2 of2 0;x8 +- r 0 dx8;x9 +- l dx8 0;x15 +- r dx2 0;il max x2 x9;ir min x8 x15;it */ h a1 50000;ib +- b 0 it|il it ir ib
downArrow|adj1 50000;adj2 50000|maxAdj2 */ 100000 h ss;a1 pin 0 adj1 100000;a2 pin 0 adj2 maxAdj2;dy1 */ ss a2 100000;y1 +- b 0 dy1;dx1 */ w a1 200000;x1 +- hc 0 dx1;x2 +- hc dx1 0;dy2 */ x1 dy1 wd2;y2 +- y1 dy2 0|x1 t x2 y2
downArrowCallout|adj3 25000;adj4 64977|maxAdj3 */ 100000 h ss;a3 pin 0 adj3 maxAdj3;q2 */ a3 ss h;maxAdj4 +- 100000 0 q2;a4 pin 0 adj4 maxAdj4;y2 */ h a4 100000|l t r y2
ellipseRibbon|adj1 25000;adj2 50000;adj3 12500|a1 pin 0 adj1 100000;a2 pin 25000 adj2 75000;q10 +- 100000 0 a1;q11 */ q10 1 2;q12 +- a1 0 q11;minAdj3 max 0 q12;a3 pin minAdj3 adj3 a1;dx2 */ w a2 200000;x2 +- hc 0 dx2;x3 +- x2 wd8 0;x5 +- r 0 x2;dy1 */ h a3 100000;f1 */ 4 dy1 w;q1 */ x3 x3 w;q1 */ h a1 100000;dy3 +- q1 0 dy1;q3 */ x2 x2 w;q4 +- x2 0 q3;q5 */ f1 q4 1;y3 +- q5 dy3 0;rh +- b 0 q1;y6 +- y3 rh 0|x2 q1 x5 y6
ellipseRibbon2|adj1 25000;adj2 50000;adj3 12500|a1 pin 0 adj1 100000;a2 pin 25000 adj2 75000;q10 +- 100000 0 a1;q11 */ q10 1 2;q12 +- a1 0 q11;minAdj3 max 0 q12;a3 pin minAdj3 adj3 a1;dx2 */ w a2 200000;x2 +- hc 0 dx2;x3 +- x2 wd8 0;x5 +- r 0 x2;dy1 */ h a3 100000;f1 */ 4 dy1 w;q1 */ x3 x3 w;q1 */ h a1 100000;dy3 +- q1 0 dy1;q3 */ x2 x2 w;q4 +- x2 0 q3;q5 */ f1 q4 1;u3 +- q5 dy3 0;rh +- b 0 q1;u6 +- u3 rh 0;y6 +- b 0 u6|x2 y6 x5 rh
flowChartAlternateProcess||il */ ssd6 29289 100000;ir +- r 0 il;ib +- b 0 il|il il ir ib
flowChartCollate||ir */ w 3 4;ib */ h 3 4|wd4 hd4 ir ib
flowChartConnector||idx cos wd2 2700000;idy sin hd2 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
flowChartDecision||ir */ w 3 4;ib */ h 3 4|wd4 hd4 ir ib
flowChartDelay||idx cos wd2 2700000;idy sin hd2 2700000;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|l it ir ib
flowChartDisplay||x2 */ w 5 6|wd6 t x2 b
flowChartDocument||y1 */ h 17322 21600|l t r y1
flowChartExtract||x2 */ w 3 4|wd4 vc x2 b
flowChartInputOutput||x5 */ w 4 5|wd5 t x5 b
flowChartInternalStorage|||wd8 hd8 r b
flowChartMagneticDisk||y3 */ h 5 6|l hd3 r y3
flowChartMagneticDrum||x2 */ w 2 3|wd6 t x2 b
flowChartMagneticTape||idx cos wd2 2700000;idy sin hd2 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
flowChartManualInput|||l hd5 r b
flowChartManualOperation||x3 */ w 4 5|wd5 t x3 b
flowChartMerge||x2 */ w 3 4|wd4 t x2 vc
flowChartMultidocument||y2 */ h 3675 21600;y8 */ h 20782 21600;x5 */ w 18595 21600|l y2 x5 y8
flowChartOfflineStorage||x4 */ w 3 4|wd4 t x4 vc
flowChartOffpageConnector||y1 */ h 4 5|l t r y1
flowChartOnlineStorage||x2 */ w 5 6|wd6 t x2 b
flowChartOr||idx cos wd2 2700000;idy sin hd2 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
flowChartPredefinedProcess||x2 */ w 7 8|wd8 t x2 b
flowChartPreparation||x2 */ w 4 5|wd5 t x2 b
flowChartPunchedCard|||l hd5 r b
flowChartPunchedTape||ib */ h 4 5|l hd5 r ib
flowChartSort||ir */ w 3 4;ib */ h 3 4|wd4 hd4 ir ib
flowChartSummingJunction||idx cos wd2 2700000;idy sin hd2 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
flowChartTerminator||il */ w 1018 21600;ir */ w 20582 21600;it */ h 3163 21600;ib */ h 18437 21600|il it ir ib
foldedCorner|adj 16667|a pin 0 adj 50000;dy2 */ ss a 100000;y2 +- b 0 dy2|l t r y2
frame|adj1 12500|a1 pin 0 adj1 50000;x1 */ ss a1 100000;x4 +- r 0 x1;y4 +- b 0 x1|x1 x1 x4 y4
gear6|adj1 15000;adj2 3526|a1 pin 0 adj1 20000;a2 pin 0 adj2 5358;th */ ss a1 100000;lFD */ ss a2 100000;th2 */ th 1 2;l2 */ lFD 1 2;l3 +- th2 l2 0;rh +- hd2 0 th;rw +- wd2 0 th;dr +- rw 0 rh;maxr ?: dr rh rw;ha at2 maxr l3;aA1 +- 19800000 0 ha;ta11 cos rw aA1;ta12 sin rh aA1;bA1 at2 ta11 ta12;cta1 cos rh bA1;sta1 sin rw bA1;ma1 mod cta1 sta1 0;na1 */ rw rh ma1;dxa1 cos na1 bA1;dya1 sin na1 bA1;xA1 +- hc dxa1 0;yA1 +- vc dya1 0;yD2 +- h 0 yA1;xD5 +- w 0 xA1|xD5 yA1 xA1 yD2
gear9|adj1 10000;adj2 1763|a1 pin 0 adj1 20000;a2 pin 0 adj2 2679;th */ ss a1 100000;lFD */ ss a2 100000;th2 */ th 1 2;l2 */ lFD 1 2;l3 +- th2 l2 0;rh +- hd2 0 th;rw +- wd2 0 th;dr +- rw 0 rh;maxr ?: dr rh rw;ha at2 maxr l3;aD1 +- 18600000 ha 0;td11 cos rw aD1;td12 sin rh aD1;bD1 at2 td11 td12;ctd1 cos rh bD1;std1 sin rw bD1;md1 mod ctd1 std1 0;nd1 */ rw rh md1;dxd1 cos nd1 bD1;dyd1 sin nd1 bD1;xD1 +- hc dxd1 0;yD1 +- vc dyd1 0;aD3 +- 1800000 ha 0;td31 cos rw aD3;td32 sin rh aD3;bD3 at2 td31 td32;ctd3 cos rh bD3;std3 sin rw bD3;md3 mod ctd3 std3 0;nd3 */ rw rh md3;dyd3 sin nd3 bD3;yD3 +- vc dyd3 0;xA8 +- w 0 xD1|xA8 yD1 xD1 yD3
heart||il */ w 1 6;ir */ w 5 6;ib */ h 2 3|il hd4 ir ib
heptagon|hf 102572;vf 105210|swd2 */ wd2 hf 100000;shd2 */ hd2 vf 100000;svc */ vc vf 100000;dx2 */ swd2 78183 100000;dy1 */ shd2 62349 100000;x2 +- hc 0 dx2;x5 +- hc dx2 0;y1 +- svc 0 dy1;ib +- b 0 y1|x2 y1 x5 ib
hexagon|adj 25000|maxAdj */ 50000 w ss;a pin 0 adj maxAdj;q1 */ maxAdj -1 2;q2 +- a q1 0;q3 ?: q2 4 2;q4 ?: q2 3 2;q5 ?: q2 q1 0;q6 +/ a q5 q1;q7 */ q6 q4 -1;q8 +- q3 q7 0;il */ w q8 24;it */ h q8 24;ir +- r 0 il;ib +- b 0 it|il it ir ib
homePlate|adj 50000|maxAdj */ 100000 w ss;a pin 0 adj maxAdj;dx1 */ ss a 100000;x1 +- r 0 dx1;ir +/ x1 r 2|l t ir b
horizontalScroll|adj 12500|a pin 0 adj 25000;ch */ ss a 100000;ch2 */ ch 1 2;y6 +- b 0 ch;x4 +- r 0 ch2|ch ch x4 y6
irregularSeal1||x5 */ w 4627 21600;x21 */ w 16702 21600;y3 */ h 6320 21600;y9 */ h 13937 21600|x5 y3 x21 y9
irregularSeal2||x5 */ w 5372 21600;x19 */ w 14640 21600;y3 */ h 6382 21600;y17 */ h 15935 21600|x5 y3 x19 y17
leftArrow|adj1 50000;adj2 50000|maxAdj2 */ 100000 w ss;a1 pin 0 adj1 100000;a2 pin 0 adj2 maxAdj2;dx2 */ ss a2 100000;x2 +- l dx2 0;dy1 */ h a1 200000;y1 +- vc 0 dy1;y2 +- vc dy1 0;dx1 */ y1 dx2 hd2;x1 +- x2 0 dx1|x1 y1 r y2
leftArrowCallout|adj3 25000;adj4 64977|maxAdj3 */ 100000 w ss;a3 pin 0 adj3 maxAdj3;q2 */ a3 ss w;maxAdj4 +- 100000 0 q2;a4 pin 0 adj4 maxAdj4;dx2 */ w a4 100000;x2 +- r 0 dx2|x2 t r b
leftBrace|adj1 8333;adj2 50000|a2 pin 0 adj2 100000;q1 +- 100000 0 a2;q2 min q1 a2;q3 */ q2 1 2;maxAdj1 */ q3 h ss;a1 pin 0 adj1 maxAdj1;y1 */ ss a1 100000;dx1 cos wd2 2700000;dy1 sin y1 2700000;il +- r 0 dx1;it +- y1 0 dy1;ib +- b dy1 y1|il it r ib
leftBracket|adj 8333|maxAdj */ 50000 h ss;a pin 0 adj maxAdj;y1 */ ss a 100000;dx1 cos w 2700000;dy1 sin y1 2700000;il +- r 0 dx1;it +- y1 0 dy1;ib +- b dy1 y1|il it r ib
leftCircularArrow|adj1 12500;adj5 12500|a5 pin 0 adj5 25000;maxAdj1 */ a5 2 1;a1 pin 0 adj1 maxAdj1;th */ ss a1 100000;thh */ ss a5 100000;th2 */ th 1 2;rw1 +- wd2 th2 thh;rh1 +- hd2 th2 thh;idx cos rw1 2700000;idy sin rh1 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
leftRightArrow|adj1 50000;adj2 50000|maxAdj2 */ 50000 w ss;a1 pin 0 adj1 100000;a2 pin 0 adj2 maxAdj2;x2 */ ss a2 100000;x3 +- r 0 x2;dy */ h a1 200000;y1 +- vc 0 dy;y2 +- vc dy 0;dx1 */ y1 x2 hd2;x1 +- x2 0 dx1;x4 +- x3 dx1 0|x1 y1 x4 y2
leftRightArrowCallout|adj3 25000;adj4 48123|maxAdj3 */ 50000 w ss;a3 pin 0 adj3 maxAdj3;q2 */ a3 ss wd2;maxAdj4 +- 100000 0 q2;a4 pin 0 adj4 maxAdj4;dx2 */ w a4 200000;x2 +- hc 0 dx2;x3 +- hc dx2 0|x2 t x3 b
leftRightCircularArrow|adj1 12500;adj5 12500|a5 pin 0 adj5 25000;maxAdj1 */ a5 2 1;a1 pin 0 adj1 maxAdj1;th */ ss a1 100000;thh */ ss a5 100000;th2 */ th 1 2;rw1 +- wd2 th2 thh;rh1 +- hd2 th2 thh;idx cos rw1 2700000;idy sin rh1 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
leftRightRibbon|adj1 50000;adj2 50000;adj3 16667|a3 pin 0 adj3 33333;maxAdj1 +- 100000 0 a3;a1 pin 0 adj1 maxAdj1;w1 +- wd2 0 wd32;maxAdj2 */ 100000 w1 ss;a2 pin 0 adj2 maxAdj2;x1 */ ss a2 100000;x4 +- r 0 x1;dy1 */ h a1 200000;dy2 */ h a3 -200000;ly1 +- vc dy2 dy1;ry4 +- vc dy1 dy2|x1 ly1 x4 ry4
leftRightUpArrow|adj1 25000;adj2 25000;adj3 25000|a2 pin 0 adj2 50000;maxAdj1 */ a2 2 1;a1 pin 0 adj1 maxAdj1;q1 +- 100000 0 maxAdj1;maxAdj3 */ q1 1 2;a3 pin 0 adj3 maxAdj3;x1 */ ss a3 100000;dx2 */ ss a2 100000;dx3 */ ss a1 200000;y4 +- b 0 dx2;y3 +- y4 0 dx3;y5 +- y4 dx3 0;il */ dx3 x1 dx2;ir +- r 0 il|il y3 ir y5
leftUpArrow|adj1 25000;adj2 25000;adj3 25000|a2 pin 0 adj2 50000;maxAdj1 */ a2 2 1;a1 pin 0 adj1 maxAdj1;maxAdj3 +- 100000 0 maxAdj1;a3 pin 0 adj3 maxAdj3;x1 */ ss a3 100000;dx4 */ ss a2 100000;x4 +- r 0 dx4;y4 +- b 0 dx4;dx3 */ ss a1 200000;y3 +- y4 0 dx3;y5 +- y4 dx3 0;il */ dx3 x1 dx4|il y3 x4 y5
lightningBolt||x4 */ w 8757 21600;x9 */ w 13917 21600;y4 */ h 7437 21600;y10 */ h 14277 21600|x4 y4 x9 y10
mathDivide|adj1 23520|a1 pin 1000 adj1 36745;dy1 */ h a1 200000;dx1 */ w 73490 200000;y3 +- vc 0 dy1;y4 +- vc dy1 0;x1 +- hc 0 dx1;x3 +- hc dx1 0|x1 y3 x3 y4
mathEqual|adj1 23520;adj2 11760|a1 pin 0 adj1 36745;2a1 */ a1 2 1;mAdj2 +- 100000 0 2a1;a2 pin 0 adj2 mAdj2;dy1 */ h a1 100000;dy2 */ h a2 200000;dx1 */ w 73490 200000;y2 +- vc 0 dy2;y3 +- vc dy2 0;y1 +- y2 0 dy1;y4 +- y3 dy1 0;x1 +- hc 0 dx1;x2 +- hc dx1 0|x1 y1 x2 y4
mathMinus|adj1 23520|a1 pin 0 adj1 100000;dy1 */ h a1 200000;dx1 */ w 73490 200000;y1 +- vc 0 dy1;y2 +- vc dy1 0;x1 +- hc 0 dx1;x2 +- hc dx1 0|x1 y1 x2 y2
mathMultiply|adj1 23520|a1 pin 0 adj1 51965;th */ ss a1 100000;a at2 w h;sa sin 1 a;ca cos 1 a;dl mod w h 0;rw */ dl 51965 100000;lM +- dl 0 rw;xM */ ca lM 2;yM */ sa lM 2;dxAM */ sa th 2;dyAM */ ca th 2;xA +- xM 0 dxAM;yB +- yM 0 dyAM;xE +- r 0 xA;yH +- b 0 yB|xA yB xE yH
mathNotEqual|adj1 23520;adj3 11760|a1 pin 0 adj1 50000;2a1 */ a1 2 1;maxAdj3 +- 100000 0 2a1;a3 pin 0 adj3 maxAdj3;dy1 */ h a1 100000;dy2 */ h a3 200000;dx1 */ w 73490 200000;x1 +- hc 0 dx1;x8 +- hc dx1 0;y2 +- vc 0 dy2;y3 +- vc dy2 0;y1 +- y2 0 dy1;y4 +- y3 dy1 0|x1 y1 x8 y4
mathPlus|adj1 23520|a1 pin 0 adj1 73490;dx1 */ w 73490 200000;dx2 */ ss a1 200000;x1 +- hc 0 dx1;x4 +- hc dx1 0;y2 +- vc 0 dx2;y3 +- vc dx2 0|x1 y2 x4 y3
moon|adj 50000|a pin 0 adj 87500;g0 */ ss a 100000;g0w */ g0 w ss;g12 */ g0 9598 32768;g12w */ g12 w ss;g13 +- ss 0 g12;q1 */ ss ss 1;q2 */ g13 g13 1;q3 +- q1 0 q2;q4 sqrt q3;dy4 */ q4 hd2 ss;g15h +- vc 0 dy4;g16h +- vc dy4 0|g12w g15h g0w g16h
nonIsoscelesTrapezoid|adj1 25000;adj2 25000|maxAdj */ 50000 w ss;a1 pin 0 adj1 maxAdj;a2 pin 0 adj2 maxAdj;il */ wd3 a1 maxAdj;adjm max a1 a2;it */ hd3 adjm maxAdj;irt */ wd3 a2 maxAdj;ir +- r 0 irt|il it ir b
noSmoking||idx cos wd2 2700000;idy sin hd2 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
notchedRightArrow|adj1 50000;adj2 50000|maxAdj2 */ 100000 w ss;a1 pin 0 adj1 100000;a2 pin 0 adj2 maxAdj2;dx2 */ ss a2 100000;dy1 */ h a1 200000;y1 +- vc 0 dy1;y2 +- vc dy1 0;x1 */ dy1 dx2 hd2;x3 +- r 0 x1|x1 y1 x3 y2
octagon|adj 29289|a pin 0 adj 50000;x1 */ ss a 100000;il */ x1 1 2;ir +- r 0 il;ib +- b 0 il|il il ir ib
parallelogram|adj 25000|maxAdj */ 100000 w ss;a pin 0 adj maxAdj;il */ wd2 a maxAdj;q1 */ 5 a maxAdj;q2 +/ 1 q1 12;il */ q2 w 1;it */ q2 h 1;ir +- r 0 il;ib +- b 0 it|il it ir ib
pentagon|hf 105146;vf 110557|swd2 */ wd2 hf 100000;shd2 */ hd2 vf 100000;svc */ vc vf 100000;dx1 cos swd2 1080000;dx2 cos swd2 18360000;dy1 sin shd2 1080000;dy2 sin shd2 18360000;x2 +- hc 0 dx2;x3 +- hc dx2 0;y1 +- svc 0 dy1;y2 +- svc 0 dy2;it */ y1 dx2 dx1|x2 it x3 y2
pie||idx cos wd2 2700000;idy sin hd2 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
pieWedge||g1 cos w 13500000;g2 sin h 13500000;x1 +- r g1 0;y1 +- b g2 0|x1 y1 r b
plaque|adj 16667|a pin 0 adj 50000;x1 */ ss a 100000;il */ x1 70711 100000;ir +- r 0 il;ib +- b 0 il|il il ir ib
plaqueTabs||md mod w h 0;dx */ 1 md 20;y1 +- 0 b dx;x1 +- 0 r dx|dx dx x1 y1
plus|adj 25000|a pin 0 adj 50000;x1 */ ss a 100000;x2 +- r 0 x1;y2 +- b 0 x1;d +- w 0 h;il ?: d l x1;ir ?: d r x2;it ?: d x1 t;ib ?: d y2 b|il it ir ib
quadArrow|adj1 22500;adj2 22500;adj3 22500|a2 pin 0 adj2 50000;maxAdj1 */ a2 2 1;a1 pin 0 adj1 maxAdj1;q1 +- 100000 0 maxAdj1;maxAdj3 */ q1 1 2;a3 pin 0 adj3 maxAdj3;x1 */ ss a3 100000;dx2 */ ss a2 100000;dx3 */ ss a1 200000;y3 +- vc 0 dx3;y4 +- vc dx3 0;il */ dx3 x1 dx2;ir +- r 0 il|il y3 ir y4
quadArrowCallout|adj1 18515;adj2 18515;adj3 18515;adj4 48123|a2 pin 0 adj2 50000;maxAdj1 */ a2 2 1;a1 pin 0 adj1 maxAdj1;maxAdj3 +- 50000 0 a2;a3 pin 0 adj3 maxAdj3;q2 */ a3 2 1;maxAdj4 +- 100000 0 q2;a4 pin a1 adj4 maxAdj4;dx1 */ w a4 200000;dy1 */ h a4 200000;x2 +- hc 0 dx1;x7 +- hc dx1 0;y2 +- vc 0 dy1;y7 +- vc dy1 0|x2 y2 x7 y7
ribbon|adj1 16667;adj2 50000|a1 pin 0 adj1 33333;a2 pin 25000 adj2 75000;dx2 */ w a2 200000;x2 +- hc 0 dx2;x9 +- hc dx2 0;y2 */ h a1 100000|x2 y2 x9 b
ribbon2|adj1 16667;adj2 50000|a1 pin 0 adj1 33333;a2 pin 25000 adj2 75000;dx2 */ w a2 200000;x2 +- hc 0 dx2;x9 +- hc dx2 0;dy2 */ h a1 100000;y2 +- b 0 dy2|x2 t x9 y2
rightArrow|adj1 50000;adj2 50000|maxAdj2 */ 100000 w ss;a1 pin 0 adj1 100000;a2 pin 0 adj2 maxAdj2;dx1 */ ss a2 100000;x1 +- r 0 dx1;dy1 */ h a1 200000;y1 +- vc 0 dy1;y2 +- vc dy1 0;dx2 */ y1 dx1 hd2;x2 +- x1 dx2 0|l y1 x2 y2
rightArrowCallout|adj3 25000;adj4 64977|maxAdj3 */ 100000 w ss;a3 pin 0 adj3 maxAdj3;q2 */ a3 ss w;maxAdj4 +- 100000 0 q2;a4 pin 0 adj4 maxAdj4;x2 */ w a4 100000|l t x2 b
rightBrace|adj1 8333;adj2 50000|a2 pin 0 adj2 100000;q1 +- 100000 0 a2;q2 min q1 a2;q3 */ q2 1 2;maxAdj1 */ q3 h ss;a1 pin 0 adj1 maxAdj1;y1 */ ss a1 100000;dx1 cos wd2 2700000;dy1 sin y1 2700000;ir +- l dx1 0;it +- y1 0 dy1;ib +- b dy1 y1|l it ir ib
rightBracket|adj 8333|maxAdj */ 50000 h ss;a pin 0 adj maxAdj;y1 */ ss a 100000;dx1 cos w 2700000;dy1 sin y1 2700000;ir +- l dx1 0;it +- y1 0 dy1;ib +- b dy1 y1|l it ir ib
rtTriangle||it */ h 7 12;ir */ w 7 12;ib */ h 11 12|wd12 it ir ib
smileyFace||idx cos wd2 2700000;idy sin hd2 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
snip1Rect|adj 16667|a pin 0 adj 50000;dx1 */ ss a 100000;x1 +- r 0 dx1;it */ dx1 1 2;ir +/ x1 r 2|l it ir b
snip2DiagRect|adj1 0;adj2 16667|a1 pin 0 adj1 50000;a2 pin 0 adj2 50000;lx1 */ ss a1 100000;rx1 */ ss a2 100000;d +- lx1 0 rx1;dx ?: d lx1 rx1;il */ dx 1 2;ir +- r 0 il;ib +- b 0 il|il il ir ib
snip2SameRect|adj1 16667;adj2 0|a1 pin 0 adj1 50000;a2 pin 0 adj2 50000;tx1 */ ss a1 100000;bx1 */ ss a2 100000;by1 +- b 0 bx1;d +- tx1 0 bx1;dx ?: d tx1 bx1;il */ dx 1 2;ir +- r 0 il;it */ tx1 1 2;ib +/ by1 b 2|il it ir ib
snipRoundRect|adj1 16667;adj2 16667|a1 pin 0 adj1 50000;a2 pin 0 adj2 50000;x1 */ ss a1 100000;dx2 */ ss a2 100000;x2 +- r 0 dx2;il */ x1 29289 100000;ir +/ x2 r 2|il il ir b
squareTabs||md mod w h 0;dx */ 1 md 20;y1 +- 0 b dx;x1 +- 0 r dx|dx dx x1 y1
star10|adj 42533;hf 105146|a pin 0 adj 50000;swd2 */ wd2 hf 100000;iwd2 */ swd2 a 50000;ihd2 */ hd2 a 50000;sdx1 */ iwd2 80902 100000;sdy2 */ ihd2 58779 100000;sx2 +- hc 0 sdx1;sx5 +- hc sdx1 0;sy2 +- vc 0 sdy2;sy3 +- vc sdy2 0|sx2 sy2 sx5 sy3
star12|adj 37500|a pin 0 adj 50000;iwd2 */ wd2 a 50000;ihd2 */ hd2 a 50000;sdx2 cos iwd2 2700000;sdy2 sin ihd2 2700000;sx2 +- hc 0 sdx2;sx5 +- hc sdx2 0;sy2 +- vc 0 sdy2;sy5 +- vc sdy2 0|sx2 sy2 sx5 sy5
star16|adj 37500|a pin 0 adj 50000;iwd2 */ wd2 a 50000;ihd2 */ hd2 a 50000;idx cos iwd2 2700000;idy sin ihd2 2700000;il +- hc 0 idx;it +- vc 0 idy;ir +- hc idx 0;ib +- vc idy 0|il it ir ib
star24|adj 37500|a pin 0 adj 50000;iwd2 */ wd2 a 50000;ihd2 */ hd2 a 50000;idx cos iwd2 2700000;idy sin ihd2 2700000;il +- hc 0 idx;it +- vc 0 idy;ir +- hc idx 0;ib +- vc idy 0|il it ir ib
star32|adj 37500|a pin 0 adj 50000;iwd2 */ wd2 a 50000;ihd2 */ hd2 a 50000;idx cos iwd2 2700000;idy sin ihd2 2700000;il +- hc 0 idx;it +- vc 0 idy;ir +- hc idx 0;ib +- vc idy 0|il it ir ib
star4|adj 12500|a pin 0 adj 50000;iwd2 */ wd2 a 50000;ihd2 */ hd2 a 50000;sdx cos iwd2 2700000;sdy sin ihd2 2700000;sx1 +- hc 0 sdx;sx2 +- hc sdx 0;sy1 +- vc 0 sdy;sy2 +- vc sdy 0|sx1 sy1 sx2 sy2
star5|adj 19098;hf 105146;vf 110557|a pin 0 adj 50000;swd2 */ wd2 hf 100000;shd2 */ hd2 vf 100000;svc */ vc vf 100000;iwd2 */ swd2 a 50000;ihd2 */ shd2 a 50000;sdx1 cos iwd2 20520000;sdy1 sin ihd2 3240000;sx1 +- hc 0 sdx1;sx4 +- hc sdx1 0;sy1 +- svc 0 sdy1;sy3 +- svc ihd2 0|sx1 sy1 sx4 sy3
star6|adj 28868;hf 115470|a pin 0 adj 50000;swd2 */ wd2 hf 100000;iwd2 */ swd2 a 50000;ihd2 */ hd2 a 50000;sx1 +- hc 0 iwd2;sx4 +- hc iwd2 0;sdy1 sin ihd2 3600000;sy1 +- vc 0 sdy1;sy2 +- vc sdy1 0|sx1 sy1 sx4 sy2
star7|adj 34601;hf 102572;vf 105210|a pin 0 adj 50000;swd2 */ wd2 hf 100000;shd2 */ hd2 vf 100000;svc */ vc vf 100000;iwd2 */ swd2 a 50000;ihd2 */ shd2 a 50000;sdx2 */ iwd2 78183 100000;sx2 +- hc 0 sdx2;sx5 +- hc sdx2 0;sdy1 */ ihd2 90097 100000;sdy3 */ ihd2 62349 100000;sy1 +- svc 0 sdy1;sy3 +- svc sdy3 0|sx2 sy1 sx5 sy3
star8|adj 37500|a pin 0 adj 50000;iwd2 */ wd2 a 50000;ihd2 */ hd2 a 50000;sdx1 */ iwd2 92388 100000;sdy1 */ ihd2 92388 100000;sx1 +- hc 0 sdx1;sx4 +- hc sdx1 0;sy1 +- vc 0 sdy1;sy4 +- vc sdy1 0|sx1 sy1 sx4 sy4
stripedRightArrow|adj1 50000;adj2 50000|maxAdj2 */ 84375 w ss;a1 pin 0 adj1 100000;a2 pin 0 adj2 maxAdj2;x4 */ ss 5 32;dx5 */ ss a2 100000;dy1 */ h a1 200000;y1 +- vc 0 dy1;y2 +- vc dy1 0;dx6 */ dy1 dx5 hd2;x6 +- r 0 dx6|x4 y1 x6 y2
sun|adj 25000|a pin 12500 adj 46875;g0 +- 50000 0 a;g7 */ g0 23170 32768;g8 +- 50000 g7 0;g9 +- 50000 0 g7;x8 */ w g8 100000;x9 */ w g9 100000;y8 */ h g8 100000;y9 */ h g9 100000|x9 y9 x8 y8
teardrop||idx cos wd2 2700000;idy sin hd2 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
trapezoid|adj 25000|maxAdj */ 50000 w ss;a pin 0 adj maxAdj;il */ wd3 a maxAdj;it */ hd3 a maxAdj;ir +- r 0 il|il it ir b
triangle|adj 50000|a pin 0 adj 100000;x1 */ w a 200000;x3 +- x1 wd2 0|x1 vc x3 b
upArrowCallout|adj3 25000;adj4 64977|maxAdj3 */ 100000 h ss;a3 pin 0 adj3 maxAdj3;q2 */ a3 ss h;maxAdj4 +- 100000 0 q2;a4 pin 0 adj4 maxAdj4;dy2 */ h a4 100000;y2 +- b 0 dy2|l y2 r b
upDownArrow|adj1 50000;adj2 50000|maxAdj2 */ 50000 h ss;a1 pin 0 adj1 100000;a2 pin 0 adj2 maxAdj2;y2 */ ss a2 100000;y3 +- b 0 y2;dx1 */ w a1 200000;x1 +- hc 0 dx1;x2 +- hc dx1 0;dy1 */ x1 y2 wd2;y1 +- y2 0 dy1;y4 +- y3 dy1 0|x1 y1 x2 y4
upArrow|adj1 50000;adj2 50000|maxAdj2 */ 100000 h ss;a1 pin 0 adj1 100000;a2 pin 0 adj2 maxAdj2;dy2 */ ss a2 100000;y2 +- t dy2 0;dx1 */ w a1 200000;x1 +- hc 0 dx1;x2 +- hc dx1 0;dy1 */ x1 dy2 wd2;y1 +- y2 0 dy1|x1 y1 x2 b
upDownArrowCallout|adj3 25000;adj4 48123|maxAdj3 */ 50000 h ss;a3 pin 0 adj3 maxAdj3;q2 */ a3 ss hd2;maxAdj4 +- 100000 0 q2;a4 pin 0 adj4 maxAdj4;dy2 */ h a4 200000;y2 +- vc 0 dy2;y3 +- vc dy2 0|l y2 r y3
verticalScroll|adj 12500|a pin 0 adj 25000;ch */ ss a 100000;ch2 */ ch 1 2;x6 +- r 0 ch;y4 +- b 0 ch2|ch ch x6 y4
wave|adj1 12500;adj2 0|a1 pin 0 adj1 20000;a2 pin -10000 adj2 10000;of2 */ w a2 50000;dx2 ?: of2 0 of2;x2 +- l 0 dx2;dx5 ?: of2 of2 0;x5 +- r 0 dx5;x6 +- l dx5 0;x10 +- r dx2 0;il max x2 x6;ir min x5 x10;it */ h a1 50000;ib +- b 0 it|il it ir ib
wedgeEllipseCallout||idx cos wd2 2700000;idy sin hd2 2700000;il +- hc 0 idx;ir +- hc idx 0;it +- vc 0 idy;ib +- vc idy 0|il it ir ib
wedgeRoundRectCallout|adj3 16667|u1 */ ss adj3 100000;il */ u1 29289 100000;ir +- r 0 il;ib +- b 0 il|il il ir ib
`;

let shapes: Map<string, readonly string[]> | undefined;

/** Whether the shape keeps its text to a part of its box. */
export function hasTextArea(shape: string) {
	shapes ??= new Map(SHAPES.trim().split("\n").map((line) => [line.slice(0, line.indexOf("|")), line.split("|").slice(1)]));
	return shapes.has(shape);
}

/** The text area of a shape this wide and high, with the adjustments its file sets; nothing for a shape that gives its text the whole box. */
export function shapeTextArea(shape: string, width: number, height: number, adjusted: ReadonlyMap<string, number>): TextArea | undefined {
	if (!hasTextArea(shape)) return undefined;
	const [usual = "", formulas = "", sides = ""] = shapes!.get(shape)!;
	const short = Math.min(width, height);
	const known = new Map<string, number>([
		["l", 0], ["t", 0], ["r", width], ["b", height], ["w", width], ["h", height], ["hc", width / 2], ["vc", height / 2],
		["ss", short], ["ls", Math.max(width, height)],
	]);
	for (const part of split(usual)) known.set(part[0]!, adjusted.get(part[0]!) ?? Number(part[1]));

	// Besides the formulas' own names there are plain numbers, parts of a side (wd2, hd4, ssd8) and of a turn (cd4, 3cd8).
	const value = (word: string) => {
		const found = known.get(word);
		if (found !== undefined) return found;
		const part = /^(w|h|ss)d(\d+)$/.exec(word);
		if (part) return known.get(part[1]!)! / Number(part[2]);
		const turn = /^(\d*)cd(\d)$/.exec(word);
		if (turn) return ((Number(turn[1] || 1) * 360) / Number(turn[2])) * 60000;
		return Number(word);
	};
	for (const [name, operation, ...words] of split(formulas)) known.set(name!, work(operation!, words.map(value)));

	const [left, top, right, bottom] = sides.split(" ").map(value) as [number, number, number, number];
	return [left, top, right, bottom].every(Number.isFinite) && right > left && bottom > top ? { left, top, right, bottom } : undefined;
}

function split(parts: string) {
	return parts ? parts.split(";").map((part) => part.split(" ")) : [];
}

/** The standard's operations; its angles are in sixty-thousandths of a degree. */
function work(operation: string, [x = 0, y = 0, z = 0]: readonly number[]): number {
	const angle = (Math.PI / 180) / 60000;
	switch (operation) {
		case "val": return x;
		case "*/": return z ? (x * y) / z : 0;
		case "+-": return x + y - z;
		case "+/": return z ? (x + y) / z : 0;
		case "?:": return x > 0 ? y : z;
		case "abs": return Math.abs(x);
		case "min": return Math.min(x, y);
		case "max": return Math.max(x, y);
		case "pin": return y < x ? x : y > z ? z : y;
		case "mod": return Math.hypot(x, y, z);
		case "sqrt": return Math.sqrt(x);
		case "sin": return x * Math.sin(y * angle);
		case "cos": return x * Math.cos(y * angle);
		case "tan": return x * Math.tan(y * angle);
		case "at2": return Math.atan2(y, x) / angle;
		case "cat2": return x * Math.cos(Math.atan2(z, y));
		case "sat2": return x * Math.sin(Math.atan2(z, y));
		default: return Number.NaN;
	}
}
