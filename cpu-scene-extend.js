/** CPU-only mirrored-edge scene extension. Not generative inpainting. */
export function getSceneExtensionPlan(sourceWidth,sourceHeight,targetWidth,targetHeight){
 for(const v of [sourceWidth,sourceHeight,targetWidth,targetHeight])if(!Number.isFinite(v)||v<=0)throw new TypeError("Scene extension dimensions must be positive numbers.");
 const scale=Math.min(targetWidth/sourceWidth,targetHeight/sourceHeight);
 const fit={x:(targetWidth-sourceWidth*scale)/2,y:(targetHeight-sourceHeight*scale)/2,width:sourceWidth*scale,height:sourceHeight*scale},bands=[];
 if(fit.y>.5){const strip=sourceHeight*.18;bands.push({side:"top",source:{x:0,y:0,width:sourceWidth,height:strip}},{side:"bottom",source:{x:0,y:sourceHeight-strip,width:sourceWidth,height:strip}});}
 if(fit.x>.5){const strip=sourceWidth*.18;bands.push({side:"left",source:{x:0,y:0,width:strip,height:sourceHeight}},{side:"right",source:{x:sourceWidth-strip,y:0,width:strip,height:sourceHeight}});}
 return{fit,bands};
}
export function drawSceneExtension(sample,context,sw,sh,tw,th,fit){
 const plan=getSceneExtensionPlan(sw,sh,tw,th),r=fit||plan.fit,right=r.x+r.width,bottom=r.y+r.height;
 context.save();context.fillStyle="#15151d";context.fillRect(0,0,tw,th);context.imageSmoothingEnabled=true;context.imageSmoothingQuality="high";
 for(const band of plan.bands){context.save();context.filter="blur(1.2px)";
  if(band.side==="top"){context.beginPath();context.rect(0,0,tw,r.y);context.clip();context.translate(0,2*r.y);context.scale(1,-1);sample.draw(context,band.source.x,band.source.y,band.source.width,band.source.height,r.x,r.y,r.width,r.y);}
  else if(band.side==="bottom"){const h=th-bottom;context.beginPath();context.rect(0,bottom,tw,h);context.clip();context.translate(0,2*bottom);context.scale(1,-1);sample.draw(context,band.source.x,band.source.y,band.source.width,band.source.height,r.x,bottom-h,r.width,h);}
  else if(band.side==="left"){context.beginPath();context.rect(0,0,r.x,th);context.clip();context.translate(2*r.x,0);context.scale(-1,1);sample.draw(context,band.source.x,band.source.y,band.source.width,band.source.height,r.x,r.y,r.x,r.height);}
  else{const w=tw-right;context.beginPath();context.rect(right,0,w,th);context.clip();context.translate(2*right,0);context.scale(-1,1);sample.draw(context,band.source.x,band.source.y,band.source.width,band.source.height,right-w,r.y,w,r.height);}
  context.restore();
 }context.restore();return plan;
}