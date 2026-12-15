async function callGmailAction(env,payload) {
 if(!env.GMAIL_APPS_SCRIPT_URL || !env.GMAIL_APPS_SCRIPT_TOKEN) throw new Error("Gmail Apps Script URL or token secret is missing");
 const response=await fetch(env.GMAIL_APPS_SCRIPT_URL,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...payload,token:env.GMAIL_APPS_SCRIPT_TOKEN}),redirect:"follow"});
 const raw=await response.text();
 let data; try { data=JSON.parse(raw); } catch { throw new Error("Apps Script returned a non-JSON response (HTTP "+response.status+"). Check web app deployment access."); }
 if(!response.ok || data.ok!==true) throw new Error(String(data.error||data.message||("Apps Script request failed with HTTP "+response.status)).slice(0,240));
 return data;
}
async function callGmailTest(env) { return callGmailAction(env,{action:"test"}); }

function outreachService(category,summary) {
 const text=(String(category||"")+" "+String(summary||"")).toLowerCase();
 if(/3d|animation|motion|cgi|product video|explainer/.test(text)) return "3D product animation, motion graphics and product videos";
 if(/website|web design|web development|landing page|ecommerce|e-commerce|shopify|redesign/.test(text)) return "website design and development, UI/UX and landing pages";
 return "web development, UI/UX and motion design";
}
async function sendProspectOutreach(env,x) {
 return {sent:false,reason:"Outreach sending is paused. Prepare a draft for Emmanuel's review and explicit approval."};
}
async function queueGmailProspectAlerts(env,qualified,outreachResults) {
 if(!qualified.length) return {queued:0,sent:false};
 const queueKey="prospect:gmail_alert_queue";
 let queue=[]; try { queue=JSON.parse(await env.CITY_DATA.get(queueKey)||"[]"); if(!Array.isArray(queue)) queue=[]; } catch { queue=[]; }
 const sentByKey=new Map(outreachResults.map(x=>[x.key,x]));
 for(const x of qualified) {
  if(queue.some(q=>q.key===x.item.key)) continue;
  const send=sentByKey.get(x.item.key);
  queue.push({key:x.item.key,name:String(x.lead.company_or_person||"Prospect").slice(0,100),email:x.email||"",status:send?.sent?"Outreach sent":(send?.reason||"Manual review required"),need:String(x.lead.summary||x.item.title||"").slice(0,220),source:x.item.url});
 }
 queue=queue.slice(-100);
 await env.CITY_DATA.put(queueKey,JSON.stringify(queue),{expirationTtl:604800});
 const last=Number(await env.CITY_DATA.get("prospect:gmail_alert_last")||"0");
 if(Date.now()-last<6*60*60*1000) return {queued:queue.length,sent:false,reason:"Digest is queued for the next alert window"};
 const lines=queue.slice(0,60).map((q,i)=>(i+1)+". "+q.name+" | "+(q.email||"No verified email")+" | "+q.status+"\nNeed: "+q.need+"\nSource: "+q.source);
 const message="CITY COMMUNITY prospect digest\n\nNew qualified prospects are listed below. Outreach is sent only when a public company-domain email is found and the daily sending cap permits it. Please review project details before any follow-up.\n\n"+lines.join("\n\n");
 const result=await callGmailAction(env,{action:"alert",subject:"CITY COMMUNITY: "+queue.length+" qualified prospect(s)",message});
 await env.CITY_DATA.put("prospect:gmail_alert_last",String(Date.now()),{expirationTtl:604800});
 await env.CITY_DATA.put(queueKey,"[]",{expirationTtl:604800});
 return {queued:queue.length,sent:true,message:result.message||"Alert submitted"};
}

function json(data,status=200) { return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8" } }); }
async function telegram(env,method,payload={}) {
 const token=env.TELEGRAM_BOT_TOKENN;if(!token)throw new Error("Telegram bot token is not configured");
 const response=await fetch("https://api.telegram.org/bot"+token+"/"+method,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});
 let data;try{data=await response.json();}catch{const err=new Error("Telegram API returned a non-JSON response (HTTP "+response.status+")");err.status=response.status;err.permanent=response.status>=400&&response.status<500&&response.status!==429;throw err;}
 if(!response.ok||data.ok!==true){const status=Number(data.error_code||response.status||0);const err=new Error("Telegram API "+method+" failed: "+String(data.description||("HTTP "+status)).slice(0,240));err.status=status;err.retryAfter=Number(data.parameters?.retry_after||0);err.permanent=status>=400&&status<500&&status!==429;throw err;}
 return data.result;
}

async function getPublicContactDetails(item) {
 let pageText = String(item.title||"")+" "+String(item.snippet||"");
 try {
  const response=await fetch(item.url,{headers:{"User-Agent":"Mozilla/5.0 (compatible; CITY-COMMUNITY-ProspectScout/1.0)","Accept":"text/html"},signal:AbortSignal.timeout(4500)});
  if(response.ok) {
   const html=(await response.text()).slice(0,250000);
   pageText+=" "+html.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<[^>]+>/g," ").replace(/&amp;/g,"&").replace(/&nbsp;/g," ");
  }
 } catch {}
 const telegramLinks=[...pageText.matchAll(/https?:\/\/(?:t\.me|telegram\.me)\/([A-Za-z0-9_]{5,32})(?:[/?#]|\b)/gi)].map(m=>"https://t.me/"+m[1]).filter(x=>!/(joinchat|share|addstickers|proxy|socks)/i.test(x));
 const handles=[...pageText.matchAll(/(?:^|[^A-Za-z0-9_])@([A-Za-z][A-Za-z0-9_]{4,31})\b/g)].map(m=>"@"+m[1]);
 const phones=[...new Set((pageText.match(/(?:\+?\d[\d\s().-]{7,}\d)/g)||[]).map(x=>x.trim().replace(/\s+/g," ")).filter(x=>{const n=x.replace(/\D/g,"");return n.length>=9&&n.length<=15;}))].slice(0,5);
 const publicHandles=[...new Set(telegramLinks.concat(handles))].slice(0,5);
 return {telegram:publicHandles,phones};
}

async function shaKey(value) { const bytes=new TextEncoder().encode(value); const digest=await crypto.subtle.digest("SHA-256",bytes); return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,"0")).join(""); }

function hostOf(value) { try { return new URL(value).hostname.toLowerCase().replace(/^www\./,""); } catch { return ""; } }
function blockedProspectHost(host) {
 const h=String(host||"").toLowerCase(), blocked=["bing.com","microsoft.com","google.com","youtube.com","wikipedia.org","amazonaws.com","cloudflare.com","indeed.com","glassdoor.com","ziprecruiter.com","monster.com","jooble.org","simplyhired.com","careerbuilder.com","upwork.com","fiverr.com","freelancer.com","peopleperhour.com","guru.com"];
 return !h || blocked.some(x=>h===x||h.endsWith("."+x));
}
function sourceKind(host) {
 const h=String(host||"").toLowerCase();
 if(h.includes("linkedin.com"))return "LinkedIn public page";
 if(h.includes("instagram.com"))return "Instagram public page";
 if(h==="t.me"||h.endsWith(".t.me"))return "Public Telegram page";
 if(h.includes("reddit.com"))return "Reddit public post";
 if(h==="x.com"||h.includes("twitter.com"))return "X public post";
 if(h.includes("facebook.com"))return "Facebook public page";
 return "Public web source";
}
function isRelevantProspectResult(item) {
 const host=hostOf(item.url), t=(String(item.title||"")+" "+String(item.snippet||"")).toLowerCase();
 if(blockedProspectHost(host))return false;
 if(/sign in|log in|login|account access|privacy policy|terms of service|tracking number|basketball roster|football roster|job listings|salary guide|definition of|what is a website|tutorial|course syllabus|free course|resume|cv template/.test(t))return false;
 const service=/(website|web design|web designer|web developer|web development|redesign|revamp|ecommerce|e-commerce|shopify|wordpress|ui\s*\/?\s*ux|product design|motion graphics|motion designer|animation|animator|3d product|cgi|explainer|promo video|product video|brand film|launch campaign|digital experience|landing page|web app)/.test(t);
 const intent=/(looking for|seeking|need(?:s|ed)?|need help|want(?:s|ed|ing)?|require(?:s|d)?|recommend|commission|project brief|open call|hiring freelance|freelance.{0,35}(designer|developer|animator|agency)|planning to launch|launching|rebrand|redesign|new product|campaign brief|agency partner|white label|outsourced|overflow project|request for proposal|\brfp\b)/.test(t);
 // Search phrases already express buying intent; Gemini and original-source verification apply the strict qualification checks.
 return service;
}
function unwrapBingResult(link) {
 try {
  let current=new URL(link);
  for(let i=0;i<3;i++){
   const host=current.hostname.toLowerCase();
   if(host!=="bing.com"&&!host.endsWith(".bing.com")) return /^https?:$/.test(current.protocol)?current.href:"";
   let target=current.searchParams.get("url")||current.searchParams.get("u")||current.searchParams.get("r");
   if(!target)return "";
   if(target.startsWith("a1")){
    let encoded=target.slice(2).replace(/-/g,"+").replace(/_/g,"/");
    encoded=encoded.padEnd(Math.ceil(encoded.length/4)*4,"=");
    target=atob(encoded);
   } else {
    try { target=decodeURIComponent(target); } catch {}
   }
   current=new URL(target);
  }
  const host=current.hostname.toLowerCase();
  return host==="bing.com"||host.endsWith(".bing.com")?"":current.href;
 } catch { return ""; }
}
async function bingRssSearch(query,source) {
 const searchQuery=query+" -Microsoft -support -account -techcommunity -Wikipedia -site:microsoft.com -site:wikipedia.org";
 const u="https://www.bing.com/search?format=rss&count=25&q="+encodeURIComponent(searchQuery);
 const r=await fetch(u,{headers:{"User-Agent":"Mozilla/5.0 CITY-COMMUNITY-ProspectScout/3.0","Accept":"application/rss+xml,application/xml,text/xml"},signal:AbortSignal.timeout(12000)});
 if(!r.ok)throw new Error("Bing RSS returned HTTP "+r.status);
 const xml=(await r.text()).slice(0,900000),items=[];
 const dec=v=>String(v||"").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,"$1").replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&#39;/g,"'").trim();
 for(const m of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)){
  const b=m[1],f=n=>{const z=b.match(new RegExp("<"+n+"(?:\\s[^>]*)?>([\\s\\S]*?)<\\/"+n+">","i"));return z?dec(z[1]):"";};
  const title=f("title"),link=f("link"),snippet=f("description"),pub=f("pubDate"); if(!title||!link)continue;
  const clean=unwrapBingResult(link);
  if(!clean)continue;
  items.push({title,snippet,url:clean,published:pub?new Date(pub).toISOString():"",source});
 }
 return items;
}
async function getOfficialEmail(url) {
 const rootHost=hostOf(url);if(!rootHost||/linkedin\.com|instagram\.com|facebook\.com|reddit\.com|x\.com|twitter\.com|t\.me/.test(rootHost))return {email:"",sourceUrl:"",status:"not_found"};
 const free=["gmail.com","yahoo.com","outlook.com","hotmail.com","icloud.com","aol.com","proton.me","protonmail.com"];
 const candidates=[{url:String(url)}],seen=new Set();
 const sameOfficialDomain=host=>host===rootHost||host.endsWith("."+rootHost)||rootHost.endsWith("."+host);
 const extract=html=>{const emails=[...new Set((String(html||"").match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)||[]).map(x=>x.toLowerCase()))];return emails.find(e=>{const d=e.split("@")[1];return !free.includes(d)&&sameOfficialDomain(d);})||"";};
 for(let i=0;i<candidates.length&&i<5;i++){
  const current=candidates[i];
  try{
   const r=await fetch(current.url,{headers:{"User-Agent":"Mozilla/5.0 CITY-COMMUNITY-ProspectScout/4.1","Accept":"text/html,application/xhtml+xml"},signal:AbortSignal.timeout(5000),redirect:"follow"});
   if(!r.ok)continue;const html=(await r.text()).slice(0,350000);const email=extract(html);
   if(email)return {email,sourceUrl:r.url||current.url,status:"public_official_site_verified"};
   if(i===0){for(const m of html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)){try{const u=new URL(m[1],r.url||current.url);const h=u.hostname.toLowerCase().replace(/^www\./,"");if(!/^https?:$/.test(u.protocol)||!sameOfficialDomain(h)||!/(contact|about|team|company|impressum|legal|connect)/i.test(u.pathname+" "+u.search))continue;const clean=u.href.split("#")[0];if(!seen.has(clean)){seen.add(clean);candidates.push({url:clean});}}catch{}if(candidates.length>=5)break;}}
  }catch{}
 }
 return {email:"",sourceUrl:"",status:"not_publicly_verified"};
}
async function verifyGooglePlace(env,lead) {
 if(!env.GOOGLE_MAPS_API_KEY) return {ok:false,reason:"Google Maps API key is not configured"};
 const company=String(lead.company_or_person||"").trim(), country=String(lead.country||"").trim();
 if(!company||!country) return {ok:false,reason:"Business name or country is missing"};
 const response=await fetch("https://places.googleapis.com/v1/places:searchText",{method:"POST",headers:{"Content-Type":"application/json","X-Goog-Api-Key":env.GOOGLE_MAPS_API_KEY,"X-Goog-FieldMask":"places.id,places.displayName,places.formattedAddress,places.websiteUri,places.businessStatus"},body:JSON.stringify({textQuery:company+" "+country,pageSize:5,languageCode:"en"}),signal:AbortSignal.timeout(12000)});
 const data=await response.json().catch(()=>({}));
 if(!response.ok) throw new Error("Google Places verification HTTP "+response.status+": "+String(data.error?.message||"Request rejected").slice(0,180));
 const clean=s=>String(s||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/\b(limited|ltd|llc|inc|corp|corporation|company|co|plc|gmbh|group)\b/g," ").replace(/[^a-z0-9]+/g," ").trim();
 const tokens=clean(company).split(/\s+/).filter(x=>x.length>2);
 const aliases={"united kingdom":["united kingdom","uk","great britain"],"uk":["united kingdom","uk","great britain"],"united states":["united states","usa","us"],"usa":["united states","usa","us"]};
 const countryTerms=aliases[country.toLowerCase()]||[country.toLowerCase()];
 let best=null,bestScore=0;
 for(const p of (Array.isArray(data.places)?data.places:[])){
  const name=String(p.displayName?.text||""), address=String(p.formattedAddress||"");
  const normalized=clean(name), matched=tokens.filter(t=>normalized.includes(t)).length;
  const score=tokens.length?matched/tokens.length:0;
  const addressLower=address.toLowerCase(); const countryMatch=countryTerms.some(term=>term.length<=3?addressLower.split(/[^a-z]+/).includes(term):addressLower.includes(term));
  if(score>=0.6&&countryMatch&&score>bestScore){best=p;bestScore=score;}
 }
 if(!best) return {ok:false,reason:"Google Places could not confirm a matching business in the stated country"};
 if(!best.websiteUri) return {ok:false,reason:"Google Places matched the business but did not return an official website"};
 if(best.businessStatus==="CLOSED_PERMANENTLY") return {ok:false,reason:"Google Places marks this business permanently closed"};
 return {ok:true,id:best.id,name:best.displayName?.text||company,address:best.formattedAddress||"",website:best.websiteUri,matchScore:bestScore};
}

async function verifyOpportunitySource(item,lead) {
 const evidence=String(lead.evidence_quote||"").trim(),dmName=String(lead.decision_maker_name||"").trim(),dmRole=String(lead.person_role||"").trim(),dmEvidence=String(lead.decision_maker_evidence||"").trim();
 const published=Date.parse(item.published||"");if(!Number.isFinite(published))return {ok:false,reason:"Original opportunity publication date is unavailable"};const ageDays=(Date.now()-published)/86400000;if(ageDays>30||ageDays< -1)return {ok:false,reason:"Opportunity publication date is outside the 30-day freshness window"};
 if(!evidence)return {ok:false,reason:"No exact buying-signal quotation supplied"};
 if(!dmName||!dmRole||!dmEvidence)return {ok:false,reason:"Decision-maker name, role or source evidence is missing"};
 try{
  const r=await fetch(item.url,{headers:{"User-Agent":"Mozilla/5.0 CITY-COMMUNITY-ProspectScout/4.1","Accept":"text/html,application/xhtml+xml,text/plain"},signal:AbortSignal.timeout(8000),redirect:"follow"});
  if(!r.ok)return {ok:false,reason:"Original opportunity page unavailable (HTTP "+r.status+")"};
  const html=(await r.text()).slice(0,500000);
  const page=html.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<noscript[\s\S]*?<\/noscript>/gi," ").replace(/<[^>]+>/g," ").replace(/&amp;/g,"&").replace(/&nbsp;/g," ").replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/\s+/g," ").toLowerCase();
  const norm=s=>String(s||"").toLowerCase().replace(/\s+/g," ").trim();
  if(!page.includes(norm(evidence)))return {ok:false,reason:"Original page does not confirm the exact quoted project requirement"};
  if(!/(looking for|seeking|need(?:s|ed)? help|want(?:s|ed)?|require(?:s|d)?|commission(?:ing)?|request for proposal|project brief|freelance partner|agency partner|open call|hiring a|hire a)/i.test(page)||!/(website|web design|web development|landing page|ecommerce|e-commerce|shopify|wordpress|ui\s*\/?\s*ux|motion graphics|animation|animator|3d product|cgi|explainer video|product video|brand film|digital experience|redesign)/i.test(page))return {ok:false,reason:"Original page does not independently show both buyer intent and a relevant service need"};
  if(!page.includes(norm(dmName)))return {ok:false,reason:"Decision-maker name is not independently visible on the original source"};
  if(!page.includes(norm(dmEvidence)))return {ok:false,reason:"Decision-maker role evidence is not independently visible on the original source"};
  let profileVerified=false;const profile=String(lead.decision_maker_profile_url||"").trim();
  if(profile){try{const pu=new URL(profile);profileVerified=/linkedin\.com|crunchbase\.com/i.test(pu.hostname)&&html.toLowerCase().includes(profile.toLowerCase().replace(/&amp;/g,"&"));}catch{}}
  return {ok:true,reason:"Original page confirms the project requirement and decision-maker evidence",decisionMakerVerified:true,decisionMakerProfileVerified:profileVerified,verifiedAt:new Date().toISOString(),sourcePlatform:sourceKind(hostOf(item.url)),opportunityStatus:"confirmed_active"};
 }catch(e){return {ok:false,reason:"Original opportunity page verification failed: "+String(e?.message||e).slice(0,120)}}
}
async function callCityCommunityAIRoute(env,messages,options={}) {
 if(!env.AI || typeof env.AI.run!=="function") throw new Error("Cloudflare AI binding is unavailable.");
 const result=await env.AI.run("dynamic/city-community-primary-backup",{messages,...options},{gateway:{id:"city-community-ai"}});
 const content=result?.choices?.[0]?.message?.content;
 if(typeof content!=="string" || !content.trim()) throw new Error("AI Gateway route returned no text completion.");
 return content.trim();
}

async function classifyPublicProspects(env,batch) {
 const candidates=batch.map((x,index)=>({index,title:String(x.title||"").slice(0,240),snippet:String(x.snippet||"").slice(0,1200),url:x.url,published:x.published,source:x.source}));
 const prompt=[
 "You are the strict lead-qualification researcher for Webdev Creative Studio, an international freelance creative studio.",
 "Services: website design/development/redesign, UI/UX, interactive digital experiences, 3D product animation/CGI, motion graphics, explainers, product videos and promotional videos.",
 "Find a specific current buying signal: a business owner or authorized decision-maker publicly requesting help, inviting proposals, commissioning a defined project, or seeking a freelance/agency partner for a launch. Do not approve companies merely because they might need these services.",
 "Accept only when the title/snippet itself proves a client-side project requirement AND identifies a company/person AND gives evidence that the author can influence commissioning. If the author's authority is not evidenced, decision_maker_status must be unclear and is_lead must be false.",
 "Prioritize first-party posts by founders, owners, CEOs, marketing/product/creative directors, brand managers or agency owners. Treat search-result snippets and source labels as unverified until the linked page supports them.",
 "Reject generic company listings, vendors advertising their own services, generic job vacancies, salaried/permanent/annual roles, internships, volunteer/unpaid work, marketplaces, CV/resume requests, Nigeria-based opportunities, stale/expired items, unrelated services and ambiguous buying intent.",
 "Do not infer missing facts or invent names, roles, country, budget, email or project details. The country field must contain a clearly evidenced country where the business or project operates; use an empty string if not explicitly supported. Do not infer country from a person name, nationality, or language. Reject Nigeria-based businesses and projects. Reject directories, news, generic company pages, product launches without a request for outside help, generic vacancies, tutorials, portfolios and service providers advertising themselves. If evidence is weak, is_lead=false.",
 "Return each candidate with original index and fields: is_lead boolean, company_or_person, decision_maker_name, person_role, decision_maker_profile_url or empty, decision_maker_status confirmed|likely|unclear, decision_maker_evidence (an exact phrase from the original page showing the person role or authority), buying_intent, category, service_match array, country or empty, engagement_type project-based|freelance|permanent|unpaid|unclear, permanent_salaried_role boolean, summary, evidence_quote, confidence 0..1, rejection_reason. Never invent a name, role or profile URL.",
 "evidence_quote MUST be an exact contiguous phrase copied from title or snippet that directly demonstrates the buyer's project request, not merely a service keyword. If no exact quote supports a paid project need and buyer authority, set is_lead=false and confidence below 0.5.",
 "Return ONLY valid JSON shaped as {results:[...]}.",
 "Candidates: "+JSON.stringify(candidates)
 ].join("\n");
 const out=await callCityCommunityAIRoute(env,[{role:"system",content:"Return valid JSON only. Do not use markdown fences."},{role:"user",content:prompt}],{temperature:0.1,max_tokens:5000});
 let parsed;try{parsed=JSON.parse(out);}catch{parsed=JSON.parse(out.replace(/^```(?:json)?/i,"").replace(/```$/,"").trim());}
 const rows=Array.isArray(parsed)?parsed:(Array.isArray(parsed.results)?parsed.results:[]);
 return rows.filter(x=>x&&Number.isInteger(Number(x.index))).map(x=>({...x,index:Number(x.index)}));
}


async function registerPrivate(msg,env) {
 const owner=await env.CITY_DATA.get("admin:owner_user");
 if(!owner||String(msg.from?.id)!==String(owner)){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Only the verified community owner can register this private destination."});return;}
 await env.CITY_DATA.put("admin:private_chat",String(msg.chat.id));
 await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"✅ Private admin alerts are registered for this chat."});
}
async function registerGroupDestination(msg,env,key,label) {
 const owner=await env.CITY_DATA.get("admin:owner_user");
 if(!owner||String(msg.from?.id)!==String(owner)){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Only the verified community owner can register this group."});return;}
 if(!["group","supergroup"].includes(msg.chat?.type)){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Run this command inside the group you want to register."});return;}
 try {
  const me=await telegram(env,"getMe",{});
  const bot=await telegram(env,"getChatMember",{chat_id:msg.chat.id,user_id:me.id});
  const admin=await telegram(env,"getChatMember",{chat_id:msg.chat.id,user_id:Number(owner)});
  if(!["administrator","creator"].includes(bot.status)||!["administrator","creator"].includes(admin.status)){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"The bot and verified owner must both be group administrators. Give the bot only the permissions it needs to post messages."});return;}
  await env.CITY_DATA.put(key,String(msg.chat.id));
  await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"✅ "+label+" successfully registered."});
 } catch(e) {await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"⚠️ Permission check failed. Ensure the bot is a group administrator, then try again. "+String(e?.message||e).slice(0,150)});}
}
async function registerProspectGroup(msg,env){return registerGroupDestination(msg,env,"prospect:group_chat","Prospect Radar group");}
async function registerAdminGroup(msg,env){return registerGroupDestination(msg,env,"admin:group_chat","Admin Desk group");}

function scoreProspectQualification(lead,item,source,place,emailResult) {
 const breakdown={project_requirement_evidence:source?.ok?30:0,opportunity_freshness:0,service_relevance:Array.isArray(lead.service_match)&&lead.service_match.length?20:0,business_authenticity:place?.ok?15:0,decision_maker_verification:source?.decisionMakerVerified?10:0,official_contact_verification:emailResult?.email?5:0};
 const published=Date.parse(item.published||"");if(Number.isFinite(published)){const age=Math.max(0,(Date.now()-published)/86400000);breakdown.opportunity_freshness=age<=7?20:age<=14?15:age<=30?8:0;}
 return {total:Object.values(breakdown).reduce((a,b)=>a+b,0),breakdown};
}
function destinationMessage(record,destination) {
 const dm=record.decision_maker||{},base="Business: "+record.company_or_person+"\nProject: "+record.project_requirement+"\nSource: "+record.original_source+"\nWebsite: "+record.official_website;
 if(destination==="private_admin")return "🔎 VERIFIED CITY COMMUNITY PROJECT LEAD\n\n"+base+"\n\nDecision-maker: "+(dm.name||"Not verified")+"\nRole: "+(dm.role||"Not verified")+"\nProfile: "+(dm.profile_url||"Not publicly found")+"\nDecision-maker evidence: "+(dm.evidence||"Not verified")+"\n\nOfficial business email: "+(record.official_business_email||"Not publicly verified")+"\nEmail source: "+(record.email_source_url||"Not available")+"\n\nOriginal requirement evidence: "+record.evidence_quote+"\nQualification score: "+record.qualification_score+"/100\nScore breakdown: "+JSON.stringify(record.score_breakdown)+"\nOpportunity status: "+record.opportunity_status+"\nVerification warnings: "+(record.verification_warnings||[]).join("; ")+"\n\nOutreach status: Manual review only. No message sent to this prospect.";
 if(destination==="admin_desk")return "🛠 CITY COMMUNITY ADMIN DESK\n\n"+base+"\n\nDecision-maker verification: "+(dm.status||"not_verified")+"\nBusiness email: "+(record.official_business_email?"Publicly verified":"Not publicly verified")+"\nOpportunity: "+record.opportunity_status+"\nQualification: "+record.qualification_score+"/100\nDelivery state: tracked independently per destination\nAction: Review the original source and approve any manual follow-up.";
 return "📡 PROSPECT RADAR\n\n"+base+"\n\nOpportunity: "+record.opportunity_status+" | Score: "+record.qualification_score+"/100";
}
async function processNotificationRecordCore(env,key,notification,sendTelegram=telegram) {
 const now=Date.now(),maxAttempts=5,delays=[60000,300000,900000,3600000,21600000],result={attempted:0,delivered:0,failed:0,pending:0,retried:0,permanent:0},destinations=notification.destinations||{};
 for(const [name,d] of Object.entries(destinations)){
  if(d.status==="delivered"||d.status==="permanent_failed")continue;
  if(d.next_retry_at&&Date.parse(d.next_retry_at)>now){result.pending++;continue;}
  d.attempt_count=Number(d.attempt_count||0)+1;d.last_attempt_at=new Date().toISOString();result.attempted++;
  try{await sendTelegram(env,"sendMessage",{chat_id:d.chat_id,text:destinationMessage(notification.prospect,name).slice(0,3900),disable_web_page_preview:true});d.status="delivered";d.last_successful_delivery_at=new Date().toISOString();d.last_error="";delete d.next_retry_at;delete d.retry_after_seconds;result.delivered++;}
  catch(e){const status=Number(e?.status||0),retryAfter=Number(e?.retryAfter||0);d.last_error=String(e?.message||e).slice(0,240);d.last_http_status=status||null;d.retry_after_seconds=retryAfter||null;const permanent=!!e?.permanent||(status>=400&&status<500&&status!==429);if(permanent||d.attempt_count>=maxAttempts){d.status="permanent_failed";d.permanent_failure=true;delete d.next_retry_at;result.permanent++;result.failed++;}else{const wait=retryAfter>0?Math.max(1000,retryAfter*1000):delays[Math.min(d.attempt_count-1,delays.length-1)];d.status="pending";d.next_retry_at=new Date(now+wait).toISOString();result.pending++;result.retried++;}}
  notification.destinations[name]=d;notification.updated_at=new Date().toISOString();await env.CITY_DATA.put(key,JSON.stringify(notification),{expirationTtl:7776000});
 }
 const states=Object.values(destinations).map(x=>x.status);
 notification.status=states.length&&states.every(x=>x==="delivered")?"delivered":states.length&&states.every(x=>x==="permanent_failed"||x==="delivered")?"completed_with_failures":states.some(x=>x==="delivered")?"partially_delivered":"pending";
 notification.updated_at=new Date().toISOString();await env.CITY_DATA.put(key,JSON.stringify(notification),{expirationTtl:7776000});
 if(notification.prospect_key){try{const raw=await env.CITY_DATA.get("prospect:"+notification.prospect_key);if(raw){const p=JSON.parse(raw);p.delivery_status=notification.status;p.destination_delivery=Object.fromEntries(Object.entries(destinations).map(([k,v])=>[k,{status:v.status,attempt_count:v.attempt_count,last_error:v.last_error||"",next_retry_at:v.next_retry_at||""}]));await env.CITY_DATA.put("prospect:"+notification.prospect_key,JSON.stringify(p),{expirationTtl:7776000});}}catch{}}
 return result;
}
async function callCommunityLock(env,payload) {
 if(!env.CITY_COMMUNITY_LOCK)throw new Error("CITY_COMMUNITY_LOCK Durable Object binding is missing");
 const stub=env.CITY_COMMUNITY_LOCK.get(env.CITY_COMMUNITY_LOCK.idFromName("global-lock-coordinator-v1"));
 const response=await stub.fetch("https://city-community-lock.internal/lock",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
 let data;try{data=await response.json();}catch{throw new Error("Durable Object returned an invalid response");}
 if(!response.ok||data.ok!==true)throw new Error(String(data.error||("Durable Object request failed with HTTP "+response.status)).slice(0,240));return data;
}
async function acquireDistributedLock(env,key,ttlMs=120000) {const owner=crypto.randomUUID(),r=await callCommunityLock(env,{action:"acquire",key,owner,ttlMs});return r.acquired?{key,owner,token:Number(r.token),ttlMs,expiresAt:Number(r.expiresAt)}:null;}
async function renewDistributedLock(env,lease,ttlMs) {if(!lease)throw new Error("Missing distributed lock lease");const r=await callCommunityLock(env,{action:"renew",key:lease.key,owner:lease.owner,token:lease.token,ttlMs:ttlMs||lease.ttlMs});if(!r.renewed)throw new Error("Distributed lock lease expired or ownership changed");lease.expiresAt=Number(r.expiresAt);return lease;}
async function verifyDistributedLock(env,lease) {if(!lease)throw new Error("Missing distributed lock lease");const r=await callCommunityLock(env,{action:"verify",key:lease.key,owner:lease.owner,token:lease.token});if(!r.valid)throw new Error("Distributed lock fencing check failed; stale owner blocked");return true;}
async function releaseDistributedLock(env,lease) {if(!lease)return false;const r=await callCommunityLock(env,{action:"release",key:lease.key,owner:lease.owner,token:lease.token});return r.released===true;}
async function getDurableState(env,key) {const r=await callCommunityLock(env,{action:"get_state",key});return r.found?r.value:null;}
async function saveDurableState(env,key,value) {return callCommunityLock(env,{action:"save_state",key,value});}
async function runDurableLockAcceptanceTests(env) {
 const tests=[],run=async(name,fn)=>{try{await fn();tests.push({name,passed:true});}catch(e){tests.push({name,passed:false,error:String(e?.message||e).slice(0,180)});}},assert=(ok,message)=>{if(!ok)throw new Error(message);},wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),prefix="__acceptance__:"+crypto.randomUUID()+":";
 await run("A_atomic_simultaneous_acquire",async()=>{const key=prefix+"atomic",pair=await Promise.all([acquireDistributedLock(env,key,30000),acquireDistributedLock(env,key,30000)]);assert(Number(!!pair[0])+Number(!!pair[1])===1,"exactly one simultaneous acquire must win");await releaseDistributedLock(env,pair[0]||pair[1]);});
 await run("B_independent_lock_keys",async()=>{const a=await acquireDistributedLock(env,prefix+"a",30000),b=await acquireDistributedLock(env,prefix+"b",30000);assert(!!a&&!!b,"independent keys must not block each other");await releaseDistributedLock(env,a);await releaseDistributedLock(env,b);});
 await run("C_lease_renewal",async()=>{const l=await acquireDistributedLock(env,prefix+"renew",30000);assert(!!l,"lock should acquire");await renewDistributedLock(env,l,60000);assert(await verifyDistributedLock(env,l),"renewed owner should remain valid");await releaseDistributedLock(env,l);});
 await run("D_expired_lease_recovery",async()=>{const key=prefix+"expiry",old=await acquireDistributedLock(env,key,40);assert(!!old,"initial lock should acquire");await wait(70);const next=await acquireDistributedLock(env,key,30000);assert(!!next&&next.token>old.token,"expired lease must recover with a higher fencing token");await releaseDistributedLock(env,next);});
 await run("E_stale_owner_fenced",async()=>{const key=prefix+"stale",old=await acquireDistributedLock(env,key,40);assert(!!old,"initial lock should acquire");await wait(70);const next=await acquireDistributedLock(env,key,30000);assert(!!next,"new owner should acquire after expiry");let rejected=false;try{await verifyDistributedLock(env,old);}catch{rejected=true;}assert(rejected,"stale owner must fail verification");assert(!(await releaseDistributedLock(env,old)),"stale owner must not release new owner's lock");await releaseDistributedLock(env,next);});
 await run("F_safe_release",async()=>{const l=await acquireDistributedLock(env,prefix+"release",30000);assert(!!l,"lock should acquire");assert(await releaseDistributedLock(env,l),"current owner should release");let rejected=false;try{await verifyDistributedLock(env,l);}catch{rejected=true;}assert(rejected,"released lease must no longer verify");});
 await run("G_crash_recovery",async()=>{const key=prefix+"crash",abandoned=await acquireDistributedLock(env,key,40);assert(!!abandoned,"lock should acquire");await wait(70);const recovered=await acquireDistributedLock(env,key,30000);assert(!!recovered&&recovered.token>abandoned.token,"abandoned lease must recover after expiry");await releaseDistributedLock(env,recovered);});
 await run("H_notification_keys_independent",async()=>{const a=await acquireDistributedLock(env,prefix+"notification:one",30000),b=await acquireDistributedLock(env,prefix+"notification:two",30000);assert(!!a&&!!b,"separate notification records must lock independently");await releaseDistributedLock(env,a);await releaseDistributedLock(env,b);});
 const passed=tests.filter(x=>x.passed).length,failed=tests.length-passed;return {status:failed===0?"passed":"failed",total:tests.length,passed,failed,tests,checked_at:new Date().toISOString()};
}

const activeNotificationDeliveries=new Map();
async function processNotificationRecord(env,key,notification,sendTelegram=telegram){
 const active=activeNotificationDeliveries.get(key);if(active)return {skipped:true,attempted:0,delivered:0,failed:0,pending:0,retried:0,permanent:0};
 const lease=await acquireDistributedLock(env,"notification-record:"+key,180000);if(!lease)return {skipped:true,attempted:0,delivered:0,failed:0,pending:0,retried:0,permanent:0};
 const guardedSend=async(_env,method,payload)=>{await renewDistributedLock(env,lease,180000);const result=await sendTelegram(env,method,payload);await verifyDistributedLock(env,lease);return result;};
 const work=(async()=>{try{const result=await processNotificationRecordCore(env,key,notification,guardedSend);await verifyDistributedLock(env,lease);return result;}finally{await releaseDistributedLock(env,lease).catch(()=>{});}})();
 activeNotificationDeliveries.set(key,work);try{return await work;}finally{if(activeNotificationDeliveries.get(key)===work)activeNotificationDeliveries.delete(key);}
}

async function runTelegramMockTests(){
 const tests=[];
 const assert=(ok,detail)=>{if(!ok)throw new Error(detail);};
 const makeKv=(seed={})=>{const map=new Map(Object.entries(seed));return {map,async get(k){return map.has(k)?map.get(k):null;},async put(k,v){map.set(k,String(v));},async delete(k){map.delete(k);},async list({prefix="",limit=100}={}){return {keys:[...map.keys()].filter(k=>k.startsWith(prefix)).slice(0,limit).map(name=>({name})),list_complete:true};}};};
 const makeMockLockBinding=()=>{const locks=new Map(),fences=new Map();return {idFromName:()=>"mock-global",get:()=>({fetch:async(_url,init)=>{const p=JSON.parse(init.body),now=Date.now(),key=p.key;let result={ok:true};if(p.action==="acquire"){const cur=locks.get(key);if(cur&&cur.expiresAt>now)result={ok:true,acquired:false,expiresAt:cur.expiresAt};else{const token=(fences.get(key)||0)+1,fresh={owner:p.owner,token,expiresAt:now+Math.min(900000,Math.max(10,Number(p.ttlMs)||120000))};fences.set(key,token);locks.set(key,fresh);result={ok:true,acquired:true,...fresh};}}else if(p.action==="renew"){const cur=locks.get(key);if(cur&&cur.owner===p.owner&&cur.token===Number(p.token)&&cur.expiresAt>now){cur.expiresAt=now+Math.min(900000,Math.max(10,Number(p.ttlMs)||120000));result={ok:true,renewed:true,expiresAt:cur.expiresAt};}else result={ok:true,renewed:false};}else if(p.action==="verify"){const cur=locks.get(key);result={ok:true,valid:!!(cur&&cur.owner===p.owner&&cur.token===Number(p.token)&&cur.expiresAt>now)};}else if(p.action==="release"){const cur=locks.get(key),released=!!(cur&&cur.owner===p.owner&&cur.token===Number(p.token));if(released){cur.owner="";cur.expiresAt=0;}result={ok:true,released};}else result={ok:false,error:"unknown action"};return new Response(JSON.stringify(result),{status:200,headers:{"content-type":"application/json"}});}})};};
 const makeNotification=(id,dests)=>({notification_id:id,prospect_key:"mock_"+id,created_at:new Date().toISOString(),updated_at:new Date().toISOString(),status:"pending",prospect:{company_or_person:"MOCK TEST ONLY",project_requirement:"Simulated delivery test",original_source:"https://example.invalid"},destinations:dests});
 const dest=(chat_id)=>({chat_id,status:"pending",attempt_count:0,last_attempt_at:"",last_successful_delivery_at:"",last_error:"",next_retry_at:""});
 const run=async(name,fn)=>{try{await fn();tests.push({name,passed:true});}catch(e){tests.push({name,passed:false,error:String(e?.message||e).slice(0,200)});}};
 await run("A_success_delivery",async()=>{const kv=makeKv(),env={CITY_DATA:kv,CITY_COMMUNITY_LOCK:makeMockLockBinding()},n=makeNotification("a",{admin:dest(1)});const send=async()=>({message_id:1});const r=await processNotificationRecord(env,"prospect:delivery:mock_a",n,send);assert(r.delivered===1&&n.destinations.admin.status==="delivered","success was not persisted as delivered");});
 await run("B_temporary_503_retry",async()=>{const kv=makeKv(),env={CITY_DATA:kv,CITY_COMMUNITY_LOCK:makeMockLockBinding()},n=makeNotification("b",{admin:dest(1)});const send=async()=>{const e=new Error("mock 503");e.status=503;throw e;};const r=await processNotificationRecord(env,"prospect:delivery:mock_b",n,send);assert(r.retried===1&&n.destinations.admin.status==="pending"&&Date.parse(n.destinations.admin.next_retry_at)>Date.now(),"503 did not create a due retry");});
 await run("C_429_retry_after",async()=>{const kv=makeKv(),env={CITY_DATA:kv,CITY_COMMUNITY_LOCK:makeMockLockBinding()},n=makeNotification("c",{admin:dest(1)});const send=async()=>{const e=new Error("mock 429");e.status=429;e.retryAfter=120;throw e;};await processNotificationRecord(env,"prospect:delivery:mock_c",n,send);const wait=Date.parse(n.destinations.admin.next_retry_at)-Date.now();assert(wait>=119000&&wait<=121000,"429 retry_after was not respected: "+wait);});
 await run("D_network_timeout_recoverable",async()=>{const kv=makeKv(),env={CITY_DATA:kv,CITY_COMMUNITY_LOCK:makeMockLockBinding()},n=makeNotification("d",{admin:dest(1)});const send=async()=>{throw new Error("mock timeout");};const r=await processNotificationRecord(env,"prospect:delivery:mock_d",n,send);assert(r.retried===1&&n.destinations.admin.status==="pending","timeout was not left recoverable");});
 await run("E_partial_destination_failure",async()=>{const kv=makeKv(),env={CITY_DATA:kv,CITY_COMMUNITY_LOCK:makeMockLockBinding()},n=makeNotification("e",{ok:dest(1),bad:dest(2)});const send=async(_env,_method,p)=>{if(p.chat_id===2){const e=new Error("mock 503");e.status=503;throw e;}return {message_id:1};};const r=await processNotificationRecord(env,"prospect:delivery:mock_e",n,send);assert(n.destinations.ok.status==="delivered"&&n.destinations.bad.status==="pending"&&r.delivered===1,"partial destination state was not preserved");});
 await run("F_duplicate_reprocessing",async()=>{const kv=makeKv(),env={CITY_DATA:kv,CITY_COMMUNITY_LOCK:makeMockLockBinding()},n=makeNotification("f",{admin:dest(1)});let sends=0;const send=async()=>{sends++;return {message_id:1};};await processNotificationRecord(env,"prospect:delivery:mock_f",n,send);await processNotificationRecord(env,"prospect:delivery:mock_f",n,send);assert(sends===1,"delivered destination was sent again");});
 await run("G_pending_survives_restart",async()=>{const n=makeNotification("g",{admin:dest(1)});n.destinations.admin.next_retry_at=new Date(Date.now()-1000).toISOString();const key="prospect:delivery:mock_g",kv=makeKv({[key]:JSON.stringify(n)}),restartedEnv={CITY_DATA:kv,CITY_COMMUNITY_LOCK:makeMockLockBinding()};let sends=0;const send=async()=>{sends++;return {message_id:2};};const r=await processDueNotifications(restartedEnv,send);const saved=JSON.parse(await kv.get(key));assert(sends===1&&saved.destinations.admin.status==="delivered"&&r.delivered===1,"pending notification was not recovered after simulated restart");});
 await run("H_permanent_403_failure",async()=>{const kv=makeKv(),env={CITY_DATA:kv,CITY_COMMUNITY_LOCK:makeMockLockBinding()},n=makeNotification("h",{admin:dest(1)});const send=async()=>{const e=new Error("mock 403");e.status=403;e.permanent=true;throw e;};const r=await processNotificationRecord(env,"prospect:delivery:mock_h",n,send);assert(r.permanent===1&&n.destinations.admin.status==="permanent_failed"&&!n.destinations.admin.next_retry_at,"permanent failure was left retrying");});
 await run("I_overlapping_same_isolate_processing",async()=>{const kv=makeKv(),env={CITY_DATA:kv,CITY_COMMUNITY_LOCK:makeMockLockBinding()},n=makeNotification("i",{admin:dest(1)});let sends=0;const send=async()=>{sends++;await new Promise(resolve=>setTimeout(resolve,25));return {message_id:3};};const both=await Promise.all([processNotificationRecord(env,"prospect:delivery:mock_i",n,send),processNotificationRecord(env,"prospect:delivery:mock_i",n,send)]);assert(sends===1&&both.some(x=>x.skipped),"overlapping same-isolate processing was not serialized");});
 await run("J_cross_instance_atomic_exclusion",async()=>{const binding=makeMockLockBinding(),aEnv={CITY_DATA:makeKv(),CITY_COMMUNITY_LOCK:binding},bEnv={CITY_DATA:makeKv(),CITY_COMMUNITY_LOCK:binding},pair=await Promise.all([acquireDistributedLock(aEnv,"mock-cross-instance",30000),acquireDistributedLock(bEnv,"mock-cross-instance",30000)]);assert(Number(!!pair[0])+Number(!!pair[1])===1,"separate instances must share one lock coordinator");await releaseDistributedLock(aEnv,pair[0]||pair[1]);});
 await run("K_expired_lease_recovery",async()=>{const env={CITY_DATA:makeKv(),CITY_COMMUNITY_LOCK:makeMockLockBinding()},key="mock-expiry",old=await acquireDistributedLock(env,key,25);await new Promise(r=>setTimeout(r,40));const next=await acquireDistributedLock(env,key,30000);assert(!!next&&next.token>old.token,"expired lease did not recover with a higher token");await releaseDistributedLock(env,next);});
 await run("L_stale_owner_cannot_renew_or_release",async()=>{const env={CITY_DATA:makeKv(),CITY_COMMUNITY_LOCK:makeMockLockBinding()},key="mock-stale",old=await acquireDistributedLock(env,key,25);await new Promise(r=>setTimeout(r,40));const next=await acquireDistributedLock(env,key,30000);let rejected=false;try{await renewDistributedLock(env,old,30000);}catch{rejected=true;}assert(rejected,"stale owner renewed a new lease");assert(!(await releaseDistributedLock(env,old)),"stale owner released current lease");await releaseDistributedLock(env,next);});
 await run("M_lease_renewal",async()=>{const env={CITY_DATA:makeKv(),CITY_COMMUNITY_LOCK:makeMockLockBinding()},lease=await acquireDistributedLock(env,"mock-renew",50);await renewDistributedLock(env,lease,30000);assert(await verifyDistributedLock(env,lease),"renewed lease failed verification");await releaseDistributedLock(env,lease);});
 await run("N_independent_notification_records",async()=>{const env={CITY_DATA:makeKv(),CITY_COMMUNITY_LOCK:makeMockLockBinding()},a=await acquireDistributedLock(env,"notification:one",30000),b=await acquireDistributedLock(env,"notification:two",30000);assert(!!a&&!!b,"independent notification records blocked each other");await releaseDistributedLock(env,a);await releaseDistributedLock(env,b);});
 await run("O_fencing_token_increases",async()=>{const env={CITY_DATA:makeKv(),CITY_COMMUNITY_LOCK:makeMockLockBinding()},key="mock-fence",a=await acquireDistributedLock(env,key,25);await new Promise(r=>setTimeout(r,40));const b=await acquireDistributedLock(env,key,30000);assert(b.token>a.token,"fencing token did not increase");await releaseDistributedLock(env,b);});
 await run("P_abandoned_worker_recovery",async()=>{const env={CITY_DATA:makeKv(),CITY_COMMUNITY_LOCK:makeMockLockBinding()},key="mock-crash",abandoned=await acquireDistributedLock(env,key,25);await new Promise(r=>setTimeout(r,40));const recovered=await acquireDistributedLock(env,key,30000);assert(!!recovered&&recovered.token>abandoned.token,"abandoned worker lock did not recover");await releaseDistributedLock(env,recovered);});
 return {mode:"isolated_mock_only",total:tests.length,passed:tests.filter(x=>x.passed).length,failed:tests.filter(x=>!x.passed).length,tests};
}

async function processDueNotifications(env,sendTelegram=telegram) {
 const lease=await acquireDistributedLock(env,"notification-retry-scan",120000);if(!lease)return {skipped:true,attempted:0,delivered:0,failed:0,pending:0,retried:0,permanent:0};
 const totals={attempted:0,delivered:0,failed:0,pending:0,retried:0,permanent:0};
 try{let cursor;for(let page=0;page<10;page++){await renewDistributedLock(env,lease,120000);const options={prefix:"prospect:delivery:",limit:100};if(cursor)options.cursor=cursor;const listed=await env.CITY_DATA.list(options);for(const entry of (listed.keys||[])){await renewDistributedLock(env,lease,120000);const raw=await env.CITY_DATA.get(entry.name);if(!raw)continue;let n;try{n=JSON.parse(raw);}catch{continue;}if(!n.destinations)continue;const due=Object.values(n.destinations).some(d=>d.status==="pending"&&(!d.next_retry_at||Date.parse(d.next_retry_at)<=Date.now()));if(!due)continue;const r=await processNotificationRecord(env,entry.name,n,sendTelegram);for(const k of Object.keys(totals))totals[k]+=Number(r[k]||0);}cursor=listed.cursor||null;if(!cursor)break;}}finally{await releaseDistributedLock(env,lease).catch(()=>{});}
 return totals;
}
async function scanProspects(env,options={}) {
 if(!env.CITY_DATA||!env.GEMINI_API_KEYY)throw new Error("CITY_DATA or Gemini secret is missing.");
 const incremental=options.incremental===true,now=Date.now(),date=new Date(now).toISOString().slice(0,10),dailyKey="prospect:scan:daily:"+date,scheduledDailyKey="prospect:scan:scheduled:"+date,qualifiedCountKey="prospect:scan:qualified_count:"+date,slot=Math.floor(now/900000),intervalKey="prospect:scan:incremental:"+date+":"+slot;
 const lease=await acquireDistributedLock(env,"prospect-scan:global",900000);if(!lease)return {skipped:true,found:0,screened:0,qualified:0,deliveredAlerts:0,destinationDeliveries:0,sourceErrors:[]};
 try{
  const savedTodayState=await getDurableState(env,qualifiedCountKey),savedTodayRaw=savedTodayState===null?await env.CITY_DATA.get(qualifiedCountKey):savedTodayState,savedToday=Math.max(0,Number(savedTodayRaw||"0")||0),remainingToday=Math.max(0,5-savedToday),scanQualifiedLimit=Math.min(incremental?1:5,remainingToday);
  if(scanQualifiedLimit===0)return {skipped:true,dailyLimitReached:true,found:0,screened:0,qualified:0,deliveredAlerts:0,destinationDeliveries:0,sourceErrors:[]};
  const scheduledDone=await getDurableState(env,scheduledDailyKey),scheduledLegacy=scheduledDone===null?await env.CITY_DATA.get(scheduledDailyKey):scheduledDone;
  const dailyDone=await getDurableState(env,dailyKey),dailyLegacy=dailyDone===null?await env.CITY_DATA.get(dailyKey):dailyDone;
  const intervalDone=await getDurableState(env,intervalKey),intervalLegacy=intervalDone===null?await env.CITY_DATA.get(intervalKey):intervalDone;
  if(!incremental&&scheduledLegacy)return {skipped:true,found:0,screened:0,qualified:0,deliveredAlerts:0,destinationDeliveries:0,sourceErrors:[]};
  if(!incremental&&!options.scheduled&&dailyLegacy)return {skipped:true,found:0,screened:0,qualified:0,deliveredAlerts:0,destinationDeliveries:0,sourceErrors:[]};
  if(incremental&&!options.manual&&intervalLegacy)return {skipped:true,found:0,screened:0,qualified:0,deliveredAlerts:0,destinationDeliveries:0,sourceErrors:[]};
  const errors=[],items=[],qualified=[];const seenBusinessHosts=new Set();let successfulSearches=0,rawSearchResults=0;
  const queries=[
   '("looking for a web designer" OR "looking for a web developer" OR "need a website") project',
   '("website redesign" OR "landing page" OR "Shopify developer") ("looking for" OR "need help")',
   '("looking for an animator" OR "motion graphics" OR "3D product animation") project',
   '("product video" OR "explainer video" OR "brand film") ("commission" OR "looking for")',
   '("seeking a digital agency" OR "agency partner" OR "creative partner") launch',
   '("web design project" OR "web development project" OR "UI UX project") founder',
   '("freelance web developer" OR "freelance designer") startup project',
   '("need a Shopify website" OR "need a WordPress website" OR "ecommerce website") project',
   '("3D animation project" OR "CGI product video" OR "motion designer needed") brand',
   '("website development RFP" OR "website redesign RFP" OR "request for proposal web")',
   '("looking for a creative agency" OR "looking for a web agency") launch',
   '("hiring freelance animator" OR "hiring freelance web developer") project'
  ];
  let cursorValue=await getDurableState(env,"prospect:query_cursor");if(cursorValue===null)cursorValue=await env.CITY_DATA.get("prospect:query_cursor");let cursor=Number(cursorValue||"0");if(!Number.isInteger(cursor)||cursor<0||cursor>=queries.length)cursor=0;
  const searchCount=incremental?2:6;for(let i=0;i<searchCount;i++){try{await renewDistributedLock(env,lease,900000);const rows=await bingRssSearch(queries[(cursor+i)%queries.length]+" after:"+new Date(Date.now()-14*86400000).toISOString().slice(0,10),"Bing RSS");successfulSearches++;rawSearchResults+=rows.length;for(const x of rows)if(isRelevantProspectResult(x)&&!blockedProspectHost(hostOf(x.url)))items.push(x);}catch(e){errors.push(String(e?.message||e).slice(0,160));}}
  if(successfulSearches===0)throw new Error("All Bing RSS searches failed: "+errors.join(" | ").slice(0,500));
  await saveDurableState(env,"prospect:query_cursor",String((cursor+searchCount)%queries.length));
  const unique=new Map();for(const x of items){const key=await shaKey(x.url.split("#")[0].replace(/\/+$/,"").toLowerCase());if(!unique.has(key))unique.set(key,{...x,key});}
  const batch=[...unique.values()].slice(0,30),screened=batch.length?await classifyPublicProspects(env,batch):[];
  for(const lead of screened){
   if(qualified.length>=scanQualifiedLimit)break;
   if(!lead.is_lead||!["confirmed","likely"].includes(String(lead.decision_maker_status||"").toLowerCase()))continue;
   if(lead.permanent_salaried_role||["permanent","unpaid","unclear"].includes(String(lead.engagement_type||"").toLowerCase()))continue;
   if(!lead.country||/nigeria/i.test(lead.country)||Number(lead.confidence||0)<0.78)continue;
   const item=batch[lead.index];if(!item||await env.CITY_DATA.get("prospect:"+item.key)||await env.CITY_DATA.get("prospect:screened:"+item.key))continue;
   const source=await verifyOpportunitySource(item,lead);if(!source.ok)continue;
   const place=await verifyGooglePlace(env,lead);if(!place.ok)continue;
   const businessHost=hostOf(place.website);if(!businessHost||seenBusinessHosts.has(businessHost)||await env.CITY_DATA.get("prospect:business:"+businessHost))continue;
   const normalizedName=String(lead.company_or_person||"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim(),nameKey=normalizedName?await shaKey(normalizedName):"";
   if(nameKey&&await env.CITY_DATA.get("prospect:name:"+nameKey))continue;
   seenBusinessHosts.add(businessHost);
   const emailResult=await getOfficialEmail(place.website),score=scoreProspectQualification(lead,item,source,place,emailResult);
   if(score.total<70)continue;
   qualified.push({item,lead,place,emailResult,businessHost,nameKey,source,score});
  }
  if(qualified.length)await saveDurableState(env,qualifiedCountKey,String(savedToday+qualified.length));
  let notificationsCreated=0,deliveredAlerts=0,destinationAttempts=0,destinationDeliveries=0,failedDeliveries=0,pendingDeliveries=0,retriedNotifications=0,permanentFailures=0;
  const destinationKeys=[["private_admin","admin:private_chat"],["admin_desk","admin:group_chat"],["prospect_radar","prospect:group_chat"]];
  for(const x of qualified){
   const l=x.lead,record={company_or_person:l.company_or_person,decision_maker:{name:l.decision_maker_name,role:l.person_role,profile_url:l.decision_maker_profile_url||"",evidence:l.decision_maker_evidence,status:x.source.decisionMakerProfileVerified?"verified_profile_and_source":"verified_from_original_source"},country:l.country,project_requirement:l.summary||x.item.title,evidence_quote:l.evidence_quote,original_source:x.item.url,source_platform:x.source.sourcePlatform||sourceKind(hostOf(x.item.url)),published_at:x.item.published||"",opportunity_status:x.source.opportunityStatus||"confirmed_active",service_match:Array.isArray(l.service_match)?l.service_match:[],official_website:x.place.website,business_address:x.place.address,official_business_email:x.emailResult.email||"",email_source_url:x.emailResult.sourceUrl||"",email_verification_status:x.emailResult.status||"not_publicly_verified",qualification_score:x.score.total,score_breakdown:x.score.breakdown,verification_warnings:[!x.emailResult.email?"No official business email was publicly verified":"",!l.decision_maker_profile_url?"No public professional profile URL was found":"",!x.item.published?"Search result publication date unavailable":""].filter(Boolean),verified_at:new Date().toISOString(),outreach_status:"not_sent_manual_review_only"};
   const notificationKey="prospect:delivery:"+x.item.key,destinations={};
   if(!options.suppressNotifications){for(const [label,kvKey] of destinationKeys){const chat=await env.CITY_DATA.get(kvKey);if(chat)destinations[label]={chat_id:chat,status:"pending",attempt_count:0,last_attempt_at:"",last_successful_delivery_at:"",last_error:"",next_retry_at:""};}}
   const notification={notification_id:"prospect_"+x.item.key,prospect_key:x.item.key,created_at:new Date().toISOString(),updated_at:new Date().toISOString(),status:options.suppressNotifications?"held_for_review":"pending",prospect:record,destinations};
   await env.CITY_DATA.put("prospect:"+x.item.key,JSON.stringify({...record,delivery_status:options.suppressNotifications?"held_for_review":"queued"}),{expirationTtl:7776000});
   await env.CITY_DATA.put("prospect:business:"+x.businessHost,JSON.stringify({key:x.item.key,company:record.company_or_person,verified_at:record.verified_at}),{expirationTtl:7776000});
   if(x.nameKey)await env.CITY_DATA.put("prospect:name:"+x.nameKey,JSON.stringify({key:x.item.key,company:record.company_or_person,verified_at:record.verified_at}),{expirationTtl:7776000});
   await env.CITY_DATA.put(notificationKey,JSON.stringify(notification),{expirationTtl:7776000});notificationsCreated++;
   if(!options.suppressNotifications){await renewDistributedLock(env,lease,900000);const d=await processNotificationRecord(env,notificationKey,notification);destinationAttempts+=d.attempted;destinationDeliveries+=d.delivered;failedDeliveries+=d.failed;pendingDeliveries+=d.pending;retriedNotifications+=d.retried;permanentFailures+=d.permanent;if(d.delivered)deliveredAlerts++;}
  }
  const sweep=options.suppressNotifications?{attempted:0,delivered:0,failed:0,pending:0,retried:0,permanent:0}:await processDueNotifications(env);destinationAttempts+=sweep.attempted;destinationDeliveries+=sweep.delivered;failedDeliveries+=sweep.failed;pendingDeliveries+=sweep.pending;retriedNotifications+=sweep.retried;permanentFailures+=sweep.permanent;
  const report={at:new Date().toISOString(),mode:incremental?"incremental":"daily",searches_succeeded:successfulSearches,searches_failed:errors.length,source_errors:errors.slice(0,12),raw_search_results:rawSearchResults,found:items.length,filtered_out:Math.max(0,rawSearchResults-items.length),screened:batch.length,qualified:qualified.length,notifications_created:notificationsCreated,destination_attempts:destinationAttempts,destination_deliveries:destinationDeliveries,failed_deliveries:failedDeliveries,pending_deliveries:pendingDeliveries,retried_notifications:retriedNotifications,permanent_failures:permanentFailures,deliveredAlerts,daily_qualified_total:savedToday+qualified.length,daily_qualified_remaining:Math.max(0,5-(savedToday+qualified.length))};if(incremental)await saveDurableState(env,intervalKey,report);else if(options.scheduled)await saveDurableState(env,scheduledDailyKey,report);else await saveDurableState(env,dailyKey,report);
  return {rawSearchResults,found:items.length,filteredOut:Math.max(0,rawSearchResults-items.length),screened:batch.length,qualified:qualified.length,notificationsCreated,deliveredAlerts,destinationAttempts,destinationDeliveries,failedDeliveries,pendingDeliveries,retriedNotifications,permanentFailures,sourceErrors:errors};
 }catch(e){const message=String(e?.message||e);if(/429|quota|limit|too many requests/i.test(message)){await saveDurableState(env,"system:kv_write_status",{status:"blocked",error:message.slice(0,180),checked_at:new Date().toISOString()}).catch(()=>{});return {storageBlocked:true,error:message.slice(0,180),found:0,screened:0,qualified:0,sourceErrors:[message.slice(0,180)]};}throw e;}finally{await releaseDistributedLock(env,lease).catch(()=>{});}
}
function b64url(bytes) { let s=""; for(const b of bytes)s+=String.fromCharCode(b); return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,""); }
function fromB64url(value) { const s=String(value).replace(/-/g,"+").replace(/_/g,"/"); const padded=s+"=".repeat((4-s.length%4)%4); const binary=atob(padded); return Uint8Array.from(binary,c=>c.charCodeAt(0)); }
async function signUploadPayload(payload,secret) {
 if(!secret) throw new Error("Upload signing secret is not configured.");
 const body=b64url(new TextEncoder().encode(JSON.stringify(payload)));
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const signature=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(body)));
 return body+"."+b64url(signature);
}
async function verifyUploadPayload(token,secret) {
 try {
  const parts=String(token||"").split(".");
  if(parts.length!==2||!secret)return null;
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  if(!await crypto.subtle.verify("HMAC",key,fromB64url(parts[1]),new TextEncoder().encode(parts[0])))return null;
  const payload=JSON.parse(new TextDecoder().decode(fromB64url(parts[0])));
  if(!payload||!Number.isFinite(payload.exp)||payload.exp<Date.now())return null;
  return payload;
 } catch{return null;}
}
async function generateWithGeminiFallback(env,body,label,preferredModels) {
 const models=Array.isArray(preferredModels)&&preferredModels.length?preferredModels:["gemini-3.5-flash-lite"];
 let lastError="Gemini did not return a response.";
 for(const model of models) {
  for(let attempt=0;attempt<2;attempt++) {
   let response;
   try {
    response=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent?key="+encodeURIComponent(env.GEMINI_API_KEYY),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(65000)});
   } catch(error) {
    lastError=String(error?.message||error);
    if(attempt===0){await new Promise(r=>setTimeout(r,700));continue;}
    break;
   }
   const data=await response.json().catch(()=>({}));
   if(response.ok)return {data,model};
   lastError="HTTP "+response.status+": "+String(data.error?.message||"Gemini request failed").slice(0,180);
   if(![429,500,502,503,504].includes(response.status))throw new Error(label+" failed ("+lastError+").");
   if(attempt===0)await new Promise(r=>setTimeout(r,800));
  }
 }
 throw new Error(label+" is temporarily unavailable across the available Gemini models. "+lastError);
}

async function answerWithGemini(env,userMessage,chatId) {
 const systemPrompt="You are CITY COMMUNITY Assistant, a warm, capable, independent conversational assistant for students, entrepreneurs, professionals, freelancers and creators. Respond naturally without requiring commands. Treat greetings as conversation: if someone says hello or asks how you are, answer warmly and ask how they are doing. Understand the meaning and intent behind each message, not just keywords. Answer the actual question directly, explain clearly and offer practical next steps. If a message is vague, ask one focused clarification. Be friendly, respectful and concise but helpful. Do not merely repeat the user's words or announce that you are listening. Do not force every conversation into CITY COMMUNITY topics. Match the member's language and tone.";
 const historyKey=chatId?"chat:history:"+String(chatId):"";
 let history=[];
 if(historyKey){try{const cache=typeof caches!=="undefined"?caches.default:null;const saved=cache?await cache.match(new Request("https://city-community-assistant.internal/chat-history/"+encodeURIComponent(String(chatId)))):null;if(saved){const parsed=await saved.json();if(Array.isArray(parsed))history=parsed.filter(x=>x&&(x.role==="user"||x.role==="model")&&typeof x.text==="string").slice(-10);}}catch(e){}}
 const messages=[{role:"system",content:systemPrompt},...history.map(x=>({role:x.role==="model"?"assistant":"user",content:x.text})),{role:"user",content:String(userMessage||"").slice(0,12000)}];
 const answer=await callCityCommunityAIRoute(env,messages,{temperature:0.7,max_tokens:1800});
 if(historyKey){try{const cache=typeof caches!=="undefined"?caches.default:null;if(cache){const updated=history.concat([{role:"user",text:String(userMessage||"").slice(0,12000)},{role:"model",text:answer}]);await cache.put(new Request("https://city-community-assistant.internal/chat-history/"+encodeURIComponent(String(chatId))),new Response(JSON.stringify(updated.slice(-12)),{headers:{"Content-Type":"application/json","Cache-Control":"public, max-age=3600"}}));}}catch(e){console.warn("CITY_CHAT_HISTORY_CACHE_SKIPPED",String(e?.message||e).slice(0,100));}}
 return answer;
}

function bytesToBase64(bytes) {
 let binary="";
 for(let i=0;i<bytes.length;i+=0x8000) binary+=String.fromCharCode(...bytes.subarray(i,Math.min(i+0x8000,bytes.length)));
 return btoa(binary);
}
async function answerWithGeminiMedia(env,msg) {
 const media=msg.voice||msg.audio||msg.video||msg.video_note||msg.animation||
  (msg.document&&/^(audio|video)\//i.test(String(msg.document.mime_type||""))?msg.document:null);
 if(!media?.file_id) throw new Error("I couldn't identify an audio or video attachment.");
 const size=Number(media.file_size||0);
 if(size>20*1024*1024) throw new Error("Telegram's direct download limit is 20 MB. Send /upload to get a secure link for files up to 500 MB.");
 const token=env.TELEGRAM_BOT_TOKENN;
 const metaResponse=await fetch("https://api.telegram.org/bot"+token+"/getFile?file_id="+encodeURIComponent(media.file_id));
 const meta=await metaResponse.json().catch(()=>({}));
 if(!metaResponse.ok||meta.ok!==true||!meta.result?.file_path) throw new Error("Telegram could not prepare this media file for reading.");
 const download=await fetch("https://api.telegram.org/file/bot"+token+"/"+meta.result.file_path);
 if(!download.ok) throw new Error("Telegram media download failed (HTTP "+download.status+").");
 const bytes=new Uint8Array(await download.arrayBuffer());
 if(bytes.byteLength>20*1024*1024) throw new Error("Telegram's direct download limit is 20 MB. Use /upload for files up to 70 MB.");
 let mime=String(media.mime_type||"").toLowerCase();
 if(!mime) {
  if(msg.voice) mime="audio/ogg";
  else if(msg.audio) mime="audio/mpeg";
  else if(msg.video||msg.video_note||msg.animation) mime="video/mp4";
 }
 if(!/^(audio|video)\//.test(mime)) throw new Error("This audio/video format is not supported yet.");
 const isVideo=mime.startsWith("video/");
 const prompt=isVideo
  ?"You are CITY COMMUNITY Assistant. Your primary job is to UNDERSTAND this video and give the member a useful response, not merely produce a transcript. Watch the visuals and listen to its audio. Identify what the video is communicating, the member's likely purpose, any question or problem raised, and the important context. If the caption asks a question, answer it directly using evidence from the video. If the video explains an idea, give a clear digest and practical implications or next steps. If it shows a problem, explain what appears to be happening and suggest useful next steps without pretending to know details that are not visible. Do NOT provide a full verbatim transcript unless the member explicitly asks to transcribe the video. Quote only short key phrases when useful. If no clear request is made, give a concise summary followed by your most useful insight. Clearly flag uncertain or inaudible parts. Be thoughtful, specific, natural and concise."
  :"You are CITY COMMUNITY Assistant. Your primary job is to UNDERSTAND the speaker and respond helpfully to what they actually said, not merely write down their words. Listen to the full voice note, identify the speaker's question, goal, concern, decision or request, and answer it directly with useful reasoning and practical next steps. If the speaker asks for advice, give considered advice. If they describe a problem, explain a sensible way forward. If they share an idea, assess it and suggest improvements. If they give an instruction, acknowledge the instruction and explain what can be done. Use the wider CITY COMMUNITY context only when relevant; do not force every answer into community topics. Do NOT output a full transcript unless the speaker explicitly asks for transcription. If there is no explicit question, give a short digest of the key message and a thoughtful, useful response. Match the speaker's language where possible. First identify the actual spoken words as accurately as possible, then answer their meaning. Do not guess from background noise or tone. Do not claim the speaker is greeting you unless those words are clearly audible. If speech is absent or unintelligible, politely ask the member to record again closer to the microphone. Never invent words, topic, or intention.";
 const caption=String(msg.caption||"").trim();
 const parts=[{inlineData:{mimeType:mime,data:bytesToBase64(bytes)}},{text:prompt+(caption?"\n\nMember's caption or question: "+caption:"")}];
 const preferredModels=["gemini-3.5-flash-lite"]; const generated=await generateWithGeminiFallback(env,{contents:[{parts}],generationConfig:{temperature:0.15}},"Voice/video understanding",preferredModels);
 const answer=generated.data.candidates?.[0]?.content?.parts?.map(x=>x.text||"").join("").trim();
 if(!answer)throw new Error("Gemini returned no readable response for this media.");
 return answer;
}

async function processLargeMediaUpload(request,env,url) {
 const token=url.searchParams.get("token")||"";
 if(!/^[a-f0-9]{64}$/.test(token)) return json({ok:false,error:"This upload link is invalid or expired. Send /upload to the bot for a fresh link."},401);
 const key="media:upload:"+token;
 const raw=await env.CITY_DATA.get(key);
 if(!raw) return json({ok:false,error:"This upload link has expired or has already been used. Send /upload to the bot for a fresh link."},410);
 await env.CITY_DATA.delete(key);
 let session; try{session=JSON.parse(raw)}catch{return json({ok:false,error:"The upload session is invalid. Please request a new link."},400)}
 if(request.headers.get("Origin")!==url.origin) return json({ok:false,error:"Upload origin check failed."},403);
 const length=Number(request.headers.get("Content-Length")||0);
 const max=70*1024*1024;
 if(!length||length>max) return json({ok:false,error:"Please upload a file no larger than 70 MB."},413);
 const mime=String(request.headers.get("Content-Type")||"").split(";")[0].trim().toLowerCase();
 if(!/^(audio|video)\//.test(mime)) return json({ok:false,error:"Please choose an audio or video file in a supported format."},415);
 if(!request.body) return json({ok:false,error:"The upload body is empty."},400);
 let geminiFileName="";
 try {
  const start=await fetch("https://generativelanguage.googleapis.com/upload/v1beta/files?key="+encodeURIComponent(env.GEMINI_API_KEYY),{
   method:"POST",
   headers:{"X-Goog-Upload-Protocol":"resumable","X-Goog-Upload-Command":"start","X-Goog-Upload-Header-Content-Length":String(length),"X-Goog-Upload-Header-Content-Type":mime,"Content-Type":"application/json"},
   body:JSON.stringify({file:{display_name:"CITY COMMUNITY member media"}}),
   signal:AbortSignal.timeout(20000)
  });
  if(!start.ok) throw new Error("Gemini upload setup failed (HTTP "+start.status+").");
  const uploadUrl=start.headers.get("x-goog-upload-url");
  if(!uploadUrl) throw new Error("Gemini did not return a secure upload session.");
  const uploaded=await fetch(uploadUrl,{method:"POST",headers:{"Content-Length":String(length),"X-Goog-Upload-Offset":"0","X-Goog-Upload-Command":"upload, finalize","Content-Type":mime},body:request.body,signal:AbortSignal.timeout(120000)});
  const uploadData=await uploaded.json().catch(()=>({}));
  if(!uploaded.ok||!uploadData.file?.name) throw new Error("Gemini could not accept this media file (HTTP "+uploaded.status+").");
  let file=uploadData.file; geminiFileName=file.name;
  for(let i=0;i<12&&file.state==="PROCESSING";i++){
   await new Promise(resolve=>setTimeout(resolve,2000));
   const status=await fetch("https://generativelanguage.googleapis.com/v1beta/"+file.name+"?key="+encodeURIComponent(env.GEMINI_API_KEYY),{signal:AbortSignal.timeout(15000)});
   if(status.ok) file=await status.json();
   else if(i===11) throw new Error("Gemini is still processing this file. Please try again in a moment with a fresh /upload link.");
  }
  if(file.state!=="ACTIVE"||!file.uri) throw new Error("Gemini could not prepare this media for analysis. Please try another audio or video format.");
  const video=mime.startsWith("video/");
  const prompt=video?"You are CITY COMMUNITY Assistant. Understand the video as a whole: inspect its visuals and listen to its audio. Identify what it communicates, the speaker's intent, question, goal, concern or problem. Answer any question directly and give useful reasoning, practical advice or next steps. If it explains an idea, give a concise digest and implications. If it shows a problem, describe what is visible and suggest a sensible way forward without inventing facts. Do not provide a full transcript unless explicitly requested. If no specific question is asked, give the key message and your most useful insight. Flag unclear or inaudible details. Be thoughtful, specific and concise.":"You are CITY COMMUNITY Assistant. Understand what the speaker means, not just the words. Identify their question, intent, goal, concern, problem or instruction, then respond with useful reasoning, practical advice or next steps. Assess ideas when asked, explain sensible ways forward for problems, and acknowledge instructions. Do not provide a full transcript unless explicitly requested. If no direct question is asked, give a short digest and a useful response. Match the speaker's language where possible and flag unclear sections. Be natural, thoughtful and concise.";
  const caption=String(session.caption||"").slice(0,1500);
  const promptText=prompt+(caption?"\n\nMember's caption or question: "+caption:"");
  const generated=await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key="+encodeURIComponent(env.GEMINI_API_KEYY),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({contents:[{parts:[{text:promptText},{fileData:{mimeType:mime,fileUri:file.uri}}]}],generationConfig:{temperature:0.3}}),signal:AbortSignal.timeout(90000)});
  const result=await generated.json().catch(()=>({}));
  if(!generated.ok) throw new Error("Gemini media analysis failed (HTTP "+generated.status+"): "+String(result.error?.message||"request rejected").slice(0,160));
  const answer=result.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("").trim();
  if(!answer) throw new Error("Gemini returned no readable response for this media.");
  const chunks=[];for(let i=0;i<answer.length;i+=3600)chunks.push(answer.slice(i,i+3600));
  for(const chunk of chunks) await telegram(env,"sendMessage",{chat_id:session.chat_id,text:chunk,reply_to_message_id:session.message_id});
  return json({ok:true,message:"Your media has been understood and a response has been sent to your Telegram chat.",answer});
 } catch(error) {
  const safe=String(error?.message||error).replace(/AIza[0-9A-Za-z_-]{20,}/g,"[REDACTED]").replace(/bot[0-9]{6,}:[A-Za-z0-9_-]+/gi,"bot[REDACTED]").slice(0,350);
  console.error("CITY_LARGE_MEDIA_ERROR",safe);
  try{await telegram(env,"sendMessage",{chat_id:session.chat_id,text:"⚠️ I couldn't finish analysing that upload. "+safe+" Please send /upload for a fresh link and try again.",reply_to_message_id:session.message_id})}catch{}
  return json({ok:false,error:safe},502);
 } finally {
  if(geminiFileName) { try{await fetch("https://generativelanguage.googleapis.com/v1beta/"+geminiFileName+"?key="+encodeURIComponent(env.GEMINI_API_KEYY),{method:"DELETE",signal:AbortSignal.timeout(10000)})}catch{} }
 }
}
async function startChunkedMediaUpload(request,env,url) {
 if(request.headers.get("Origin")!==url.origin)return json({ok:false,error:"Upload origin check failed."},403);
 const link=await verifyUploadPayload(url.searchParams.get("token"),env.SETUP_TOKEN);
 if(!link||link.kind!=="city-upload-link")return json({ok:false,error:"This private upload link is invalid or expired. Return to Telegram and request a new link."},401);
 let input;try{input=await request.json()}catch{return json({ok:false,error:"Invalid upload details."},400)}
 const size=Number(input.size||0),name=String(input.name||"member media").slice(0,120),ext=(name.split(".").pop()||"").toLowerCase(),providedMime=String(input.mime||"").toLowerCase(),mime=providedMime||({mp4:"video/mp4",mov:"video/quicktime",m4v:"video/x-m4v",webm:"video/webm",mkv:"video/x-matroska",avi:"video/x-msvideo",mp3:"audio/mpeg",m4a:"audio/mp4",aac:"audio/aac",wav:"audio/wav",ogg:"audio/ogg",opus:"audio/opus",flac:"audio/flac"}[ext]||"");
 if(!Number.isSafeInteger(size)||size<1||size>500*1024*1024)return json({ok:false,error:"Choose a file no larger than 500 MB."},413);
 if(!/^(audio|video)\//.test(mime))return json({ok:false,error:"Choose a supported audio or video file."},415);
 const started=await fetch("https://generativelanguage.googleapis.com/upload/v1beta/files?key="+encodeURIComponent(env.GEMINI_API_KEYY),{method:"POST",headers:{"X-Goog-Upload-Protocol":"resumable","X-Goog-Upload-Command":"start","X-Goog-Upload-Header-Content-Length":String(size),"X-Goog-Upload-Header-Content-Type":mime,"Content-Type":"application/json"},body:JSON.stringify({file:{display_name:"CITY COMMUNITY "+name}}),signal:AbortSignal.timeout(25000)});
 if(!started.ok){const detail=await started.text().catch(()=>"");console.error("CITY_GEMINI_UPLOAD_START_ERROR",started.status,detail.slice(0,180));return json({ok:false,error:"Gemini could not start this upload (HTTP "+started.status+"). Please try again."},502)}
 const uploadUrl=started.headers.get("x-goog-upload-url");
 if(!uploadUrl)return json({ok:false,error:"Gemini did not return a resumable upload session."},502);
 const sessionToken=await signUploadPayload({kind:"city-gemini-upload",chat_id:link.chat_id,user_id:link.user_id,message_id:link.message_id,caption:link.caption||"",uploadUrl,size,mime,name,exp:Date.now()+60*60*1000},env.SETUP_TOKEN);
 return json({ok:true,chunkSize:8*1024*1024,offset:0,size,sessionToken});
}

async function receiveMediaChunk(request,env,url) {
 if(request.headers.get("Origin")!==url.origin)return json({ok:false,error:"Upload origin check failed."},403);
 const session=await verifyUploadPayload(request.headers.get("X-Upload-Session"),env.SETUP_TOKEN);
 if(!session||session.kind!=="city-gemini-upload"||!session.uploadUrl||!session.chat_id)return json({ok:false,error:"Your upload session has expired. Return to Telegram and request a fresh upload link."},401);
 const offset=Number(url.searchParams.get("offset")),length=Number(request.headers.get("Content-Length")||0);
 if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<1||length>8*1024*1024||offset+length>session.size||!request.body)return json({ok:false,error:"Invalid upload chunk or position."},413);
 const isFinal=offset+length===session.size;
 let response;
 try{response=await fetch(session.uploadUrl,{method:"POST",headers:{"Content-Length":String(length),"X-Goog-Upload-Offset":String(offset),"X-Goog-Upload-Command":isFinal?"upload, finalize":"upload","Content-Type":session.mime},body:request.body,redirect:"manual",signal:AbortSignal.timeout(90000)})}
 catch(error){console.error("CITY_GEMINI_CHUNK_NETWORK_ERROR",String(error?.message||error).slice(0,180));return json({ok:false,error:"The connection to Gemini was interrupted. You can retry this same upload chunk."},502)}
 if(response.status===308) {
  if(isFinal)return json({ok:false,error:"Gemini has not finalized the final chunk. Please retry this chunk."},502);
  return json({ok:true,offset:offset+length,size:session.size,complete:false});
 }
 const uploaded=await response.json().catch(()=>({}));
 if(!response.ok||!uploaded.file?.name||!isFinal){const detail=String(uploaded.error?.message||"");console.error("CITY_GEMINI_CHUNK_REJECTED",response.status,detail.slice(0,180));return json({ok:false,error:"Gemini rejected this upload chunk (HTTP "+response.status+"). Please retry or request a fresh link."},502)}
 let file=uploaded.file,geminiFileName=file.name;
 try {
  for(let i=0;i<30&&file.state==="PROCESSING";i++){await new Promise(r=>setTimeout(r,2000));const status=await fetch("https://generativelanguage.googleapis.com/v1beta/"+file.name+"?key="+encodeURIComponent(env.GEMINI_API_KEYY),{signal:AbortSignal.timeout(15000)});if(status.ok)file=await status.json();}
  if(file.state!=="ACTIVE"||!file.uri)throw new Error("Gemini could not finish preparing this media. Try a shorter video.");
  const isVideo=session.mime.startsWith("video/");
  const prompt=isVideo?"You are CITY COMMUNITY Assistant, helping students understand uploaded videos. Analyse the visuals and audio together. Identify the subject, lesson topic, purpose, key ideas, demonstrations, visual details and spoken explanations. If it is a lesson, explain it in clear student-friendly language, organise key points, define difficult terms and give examples. Answer the member's question using evidence from the video. If no question is asked, give a useful summary and learning takeaways. Do not invent details or provide a full transcript unless requested. Flag unclear sections.":"You are CITY COMMUNITY Assistant. Understand the speaker's intent, question, goal, concern or instruction and respond directly and helpfully. Do not provide a full transcript unless requested.";
  const promptText=prompt+(session.caption?"\n\nMember's question or caption: "+session.caption:"");
  const generated=await generateWithGeminiFallback(env,{contents:[{parts:[{text:promptText},{fileData:{mimeType:session.mime,fileUri:file.uri}}]}],generationConfig:{temperature:0.3}},"Video analysis");
  const answer=generated.data.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("").trim();
  if(!answer)throw new Error("Gemini returned no readable analysis.");
  for(let i=0;i<answer.length;i+=3600)await telegram(env,"sendMessage",{chat_id:session.chat_id,text:answer.slice(i,i+3600),reply_to_message_id:session.message_id});
  return json({ok:true,complete:true,message:"Video understood. The assistant has replied in your Telegram chat.",model:generated.model});
 } catch(error) {
  const safe=String(error?.message||error).replace(/AIza[0-9A-Za-z_-]{20,}/g,"[REDACTED]").replace(/bot[0-9]{6,}:[A-Za-z0-9_-]+/gi,"bot[REDACTED]").slice(0,300);
  console.error("CITY_CHUNKED_MEDIA_ERROR",safe);
  try{await telegram(env,"sendMessage",{chat_id:session.chat_id,text:"⚠️ I received your upload but could not finish analysing it. "+safe,reply_to_message_id:session.message_id})}catch{}
  return json({ok:false,error:safe},502);
 } finally {
  if(geminiFileName){try{await fetch("https://generativelanguage.googleapis.com/v1beta/"+geminiFileName+"?key="+encodeURIComponent(env.GEMINI_API_KEYY),{method:"DELETE",signal:AbortSignal.timeout(10000)})}catch{}}
 }
}

function largeMediaUploadPage() {
 const html=[
 '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CITY COMMUNITY video upload</title>',
 '<style>body{margin:0;background:#f4f7fb;color:#172033;font:16px system-ui,sans-serif;display:grid;min-height:100vh;place-items:center}.card{background:white;width:min(92vw,540px);padding:28px;border-radius:20px;box-shadow:0 12px 40px #17203318}h1{font-size:24px;margin:0 0 8px}.muted{color:#64748b;line-height:1.55}input,button{width:100%;box-sizing:border-box;margin-top:18px;padding:14px;border-radius:12px;font:inherit}input{border:1px solid #cbd5e1}button{border:0;background:#155eef;color:white;font-weight:700}button:disabled{opacity:.5}progress{width:100%;margin-top:18px;height:12px}#status{white-space:pre-wrap;line-height:1.5;margin-top:16px;color:#334155}</style></head><body><main class="card"><h1>CITY COMMUNITY video upload</h1><p class="muted">Upload one audio or video file up to 500 MB. The assistant will study the visuals and audio, explain the topic and key ideas, and reply in your Telegram chat. Your private link expires after 15 minutes. Once upload starts, the upload session can run for up to 60 minutes.</p><input id="file" type="file" accept="audio/*,video/*,.mp4,.mov,.m4v,.webm,.mkv,.avi,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac" onchange="window.cityFileChanged&&window.cityFileChanged()"><button id="send" type="button" onclick="window.cityStartUpload&&window.cityStartUpload()">Upload and understand</button><progress id="progress" value="0" max="100" hidden></progress><div id="status" role="status">Choose an audio or video file to begin.</div></main>',
 '<script>const file=document.getElementById("file"),button=document.getElementById("send"),status=document.getElementById("status"),bar=document.getElementById("progress"),token=new URLSearchParams(location.search).get("token"),chunkSize=8*1024*1024,maxSize=500*1024*1024;let selected=null;',
 'const refreshSelection=()=>{selected=file.files&&file.files[0]||null;button.disabled=!selected;bar.hidden=true;if(!selected)return;status.textContent=selected.name+" ("+(selected.size/1048576).toFixed(1)+" MB)";if(selected.size>maxSize){status.textContent="This file is larger than 500 MB. Choose a smaller file.";button.disabled=true;}const ext=(selected.name.split(".").pop()||"").toLowerCase();if(!/^(audio|video)\//.test(selected.type)&&!["mp4","mov","m4v","webm","mkv","avi","mp3","m4a","aac","wav","ogg","opus","flac"].includes(ext)){status.textContent="Choose a supported audio or video file.";button.disabled=true;}};file.addEventListener("change",refreshSelection);file.addEventListener("input",refreshSelection);window.cityFileChanged=refreshSelection;',
 'function sendChunk(blob,offset,sessionToken){return new Promise((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open("POST","/upload/chunk?offset="+offset);xhr.setRequestHeader("X-Upload-Session",sessionToken);xhr.setRequestHeader("Content-Type",selected.uploadMime||selected.type||"application/octet-stream");xhr.upload.onprogress=e=>{if(e.lengthComputable){bar.value=Math.round((offset+e.loaded)/selected.size*100);status.textContent="Uploading securely: "+bar.value+"%";}};xhr.onload=()=>{let data={};try{data=JSON.parse(xhr.responseText)}catch{}if(xhr.status>=200&&xhr.status<300&&data.ok)resolve(data);else reject(new Error(data.error||"Upload chunk failed (HTTP "+xhr.status+")."));};xhr.onerror=()=>reject(new Error("Network connection interrupted. Request a fresh /upload link if this continues."));xhr.send(blob);});}',
 'window.cityStartUpload=async function(){selected=file.files&&file.files[0]||selected;if(!selected){status.textContent="Please choose an audio or video file first.";return;}if(!token){status.textContent="This private upload link is missing its security token. Return to Telegram and request a fresh /upload link.";return;}const ext=(selected.name.split(".").pop()||"").toLowerCase(),mime=selected.type||({mp4:"video/mp4",mov:"video/quicktime",m4v:"video/x-m4v",webm:"video/webm",mkv:"video/x-matroska",avi:"video/x-msvideo",mp3:"audio/mpeg",m4a:"audio/mp4",aac:"audio/aac",wav:"audio/wav",ogg:"audio/ogg",opus:"audio/opus",flac:"audio/flac"}[ext]||"");if(!/^(audio|video)\//.test(mime)){status.textContent="I could not identify this file format. Please choose an MP4 or another supported audio/video file.";return;}selected.uploadMime=mime;button.disabled=true;file.disabled=true;bar.hidden=false;bar.value=0;try{status.textContent="Preparing a secure upload session…";const start=await fetch("/upload/start?token="+encodeURIComponent(token),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({size:selected.size,mime:mime,name:selected.name})});const init=await start.json();if(!start.ok||!init.ok)throw new Error(init.error||"Could not start the upload.");let offset=Number(init.offset||0);while(offset<selected.size){const end=Math.min(offset+chunkSize,selected.size),blob=selected.slice(offset,end),result=await sendChunk(blob,offset,init.sessionToken);offset=Number(result.offset||end);if(result.complete){bar.value=100;status.textContent=result.message||"Upload complete. Your assistant has replied in Telegram.";return;}}throw new Error("The upload ended before Gemini confirmed the video.");}catch(e){status.textContent=e.message+" Return to Telegram and send /upload for a fresh link.";button.disabled=false;file.disabled=false;}};',
 '</script></body></html>'
 ].join("");
 return new Response(html,{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store, max-age=0","x-content-type-options":"nosniff","referrer-policy":"no-referrer","content-security-policy":"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"}});
}
export class CityCommunityLock {
 constructor(state, env) { this.state=state; this.env=env; this.state.storage.sql.exec("CREATE TABLE IF NOT EXISTS lock_state (lock_key TEXT PRIMARY KEY, owner TEXT NOT NULL, token INTEGER NOT NULL, expires_at INTEGER NOT NULL)"); this.state.storage.sql.exec("CREATE TABLE IF NOT EXISTS state_values (state_key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL)"); }
 async fetch(request) {
  if(request.method!=="POST")return new Response(JSON.stringify({ok:false,error:"Method not allowed"}),{status:405,headers:{"content-type":"application/json"}});
  try { const p=await request.json(),key=String(p.key||"").slice(0,500),owner=String(p.owner||"").slice(0,100),action=String(p.action||""),now=Date.now(),ttl=Math.min(900000,Math.max(10,Number(p.ttlMs)||120000));
   if(!key||(!owner&&action!=="get_state"&&action!=="save_state"))return new Response(JSON.stringify({ok:false,error:"key and owner are required"}),{status:400,headers:{"content-type":"application/json"}});
   let result={ok:true};
   if(action==="acquire"){const rows=this.state.storage.sql.exec("INSERT INTO lock_state (lock_key,owner,token,expires_at) VALUES (?, ?, 1, ?) ON CONFLICT(lock_key) DO UPDATE SET owner=excluded.owner, token=lock_state.token+1, expires_at=excluded.expires_at WHERE lock_state.expires_at<=? RETURNING owner,token,expires_at",key,owner,now+ttl,now).toArray();if(rows.length)result={ok:true,acquired:true,owner:rows[0].owner,token:rows[0].token,expiresAt:rows[0].expires_at};else{const current=this.state.storage.sql.exec("SELECT owner,token,expires_at FROM lock_state WHERE lock_key=?",key).toArray()[0];result={ok:true,acquired:false,expiresAt:current?.expires_at||0};}}
   else if(action==="renew"){const rows=this.state.storage.sql.exec("UPDATE lock_state SET expires_at=? WHERE lock_key=? AND owner=? AND token=? AND expires_at>? RETURNING owner,token,expires_at",now+ttl,key,owner,Number(p.token),now).toArray();result=rows.length?{ok:true,renewed:true,token:rows[0].token,expiresAt:rows[0].expires_at}:{ok:true,renewed:false};}
   else if(action==="verify"){const rows=this.state.storage.sql.exec("SELECT owner,token,expires_at FROM lock_state WHERE lock_key=? AND owner=? AND token=? AND expires_at>?",key,owner,Number(p.token),now).toArray();result={ok:true,valid:rows.length>0,expiresAt:rows[0]?.expires_at||0};}
   else if(action==="release"){const rows=this.state.storage.sql.exec("UPDATE lock_state SET owner='',expires_at=0 WHERE lock_key=? AND owner=? AND token=? RETURNING token",key,owner,Number(p.token)).toArray();result={ok:true,released:rows.length>0};}
   else if(action==="get_state"){const rows=this.state.storage.sql.exec("SELECT value_json FROM state_values WHERE state_key=?",key).toArray();let value=null;if(rows.length){try{value=JSON.parse(rows[0].value_json);}catch{value=null;}}result={ok:true,found:rows.length>0,value};}
else if(action==="save_state"){this.state.storage.sql.exec("INSERT INTO state_values (state_key,value_json,updated_at) VALUES (?, ?, ?) ON CONFLICT(state_key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at",key,JSON.stringify(p.value),now);result={ok:true,saved:true};}
   else return new Response(JSON.stringify({ok:false,error:"Unknown lock action"}),{status:400,headers:{"content-type":"application/json"}});
   return new Response(JSON.stringify(result),{status:200,headers:{"content-type":"application/json"}});
  } catch(e) { return new Response(JSON.stringify({ok:false,error:String(e?.message||e).slice(0,240)}),{status:500,headers:{"content-type":"application/json"}}); }
 }
}

export default {async scheduled(controller,env,ctx){ctx.waitUntil((async()=>{const testKey="system:durable_object_lock_acceptance:v1";let report=null;try{report=await getDurableState(env,testKey);}catch{}if(!report){try{report=await runDurableLockAcceptanceTests(env);}catch(e){report={status:"failed",total:1,passed:0,failed:1,tests:[{name:"durable_object_self_test",passed:false,error:String(e?.message||e).slice(0,200)}],checked_at:new Date().toISOString()};}await saveDurableState(env,testKey,report);}if(report.failed>0){console.error("CITY_DURABLE_LOCK_ACCEPTANCE_FAILED",JSON.stringify({passed:report.passed,failed:report.failed}));return;}const cron=String(controller?.cron||"");if(cron==="30 9 * * *"){await processDueNotifications(env);await scanProspects(env,{scheduled:true});}else if(cron==="*/15 * * * *"){const now=new Date();if(!(now.getUTCHours()===9&&now.getUTCMinutes()===30)){await processDueNotifications(env);await scanProspects(env,{scheduled:true,incremental:true});}}else{await processDueNotifications(env);}})().catch(e=>console.error('CITY_PROSPECT_CRON_ERROR',String(e?.message||e).slice(0,300))))},async fetch(request,env) {
 const url=new URL(request.url);
 if(request.method==="GET" && url.pathname==="/health") {let lockAcceptance="pending",kvWriteStatus="unknown";try{let report=await getDurableState(env,"system:durable_object_lock_acceptance:v1");if(!report){report=await runDurableLockAcceptanceTests(env);await saveDurableState(env,"system:durable_object_lock_acceptance:v1",report);}lockAcceptance=report.status||"unknown";const kv=await getDurableState(env,"system:kv_write_status");kvWriteStatus=kv?.status||"not_checked";}catch{lockAcceptance="error";}return json({service:"CITY COMMUNITY Assistant",status:"deployed",telegramSecretConfigured:!!env.TELEGRAM_BOT_TOKENN,geminiSecretConfigured:!!env.GEMINI_API_KEYY,webhookSecretConfigured:!!env.TELEGRAM_WEBHOOK_SECRET,setupTokenConfigured:!!env.SETUP_TOKEN,opportunityStorageConfigured:!!env.CITY_DATA,durableLockBindingConfigured:!!env.CITY_COMMUNITY_LOCK,durableLockAcceptance:lockAcceptance,kvWriteStatus});}
 if(request.method==="POST" && (url.pathname==="/admin/scan"||url.pathname==="/admin/mock-telegram-tests")){
  if(!env.SETUP_TOKEN||request.headers.get("Authorization")!=="Bearer "+env.SETUP_TOKEN)return json({ok:false,error:"Unauthorized"},401);
  if(url.pathname==="/admin/mock-telegram-tests"){const result=await runTelegramMockTests();return json({ok:result.failed===0,...result},result.failed===0?200:500);}
  try{const result=await scanProspects(env,{incremental:true,manual:true,suppressNotifications:true});return json({ok:!result.skipped,mode:"immediate_incremental",telegramNotificationsSent:0,...result},result.skipped?409:200);}
  catch(e){console.error("CITY_ADMIN_SCAN_ERROR",String(e?.message||e).slice(0,220));return json({ok:false,error:"Immediate prospect scan failed. Check Worker logs."},500);}
 }
 
 if(request.method==="GET" && url.pathname==="/setup") {
  if(!env.SETUP_TOKEN || url.searchParams.get("key")!==env.SETUP_TOKEN) return json({ok:false,error:"Unauthorized"},401);
  if(!env.TELEGRAM_BOT_TOKENN || !env.TELEGRAM_WEBHOOK_SECRET) return json({ok:false,error:"Telegram token and webhook secret must be configured as Cloudflare Secrets first"},503);
  const webhookUrl=url.origin+"/webhook"; const result=await telegram(env,"setWebhook",{url:webhookUrl,secret_token:env.TELEGRAM_WEBHOOK_SECRET,allowed_updates:["message"]}); return json({ok:true,webhookUrl,result});
 }
 if(request.method==="GET" && url.pathname==="/upload") return largeMediaUploadPage();
 if(request.method==="POST" && url.pathname==="/upload/start") return startChunkedMediaUpload(request,env,url);
 if(request.method==="POST" && url.pathname==="/upload/chunk") return receiveMediaChunk(request,env,url);
 if(request.method==="POST" && url.pathname==="/upload") return json({ok:false,error:"Please use the secure chunked upload page. Open the private link sent by the bot."},410);
 if(request.method==="POST" && url.pathname==="/webhook") {
  if(!env.TELEGRAM_BOT_TOKENN || !env.GEMINI_API_KEYY || !env.TELEGRAM_WEBHOOK_SECRET) return json({ok:false,error:"Required secrets are not configured"},503);
  if(request.headers.get("X-Telegram-Bot-Api-Secret-Token")!==env.TELEGRAM_WEBHOOK_SECRET) return json({ok:false,error:"Unauthorized"},401);
  let update; try{update=await request.json()}catch{return json({ok:false,error:"Invalid JSON"},400)}
  const msg=update.message; if(!msg?.chat?.id) return json({ok:true,ignored:true});
  const t=String(msg.text||msg.caption||"").trim(), isPrivate=msg.chat.type==="private", registeredOpportunityChat=await env.CITY_DATA.get("admin:opportunities_chat"), inOpportunities=String(msg.chat.id)===String(registeredOpportunityChat||""), mentioned=t.includes("@CityCommunityGlobalBot"), replied=!!msg.reply_to_message;
  const commandMatch=t.match(/^\/([a-z0-9_]+)(?:@CityCommunityGlobalBot)?(?:\s+([\s\S]*))?$/i);
  const commandName=commandMatch?commandMatch[1].toLowerCase():"";
  const commandArgs=commandMatch?String(commandMatch[2]||"").trim():"";
  if(isPrivate && /^\/upload(?:@CityCommunityGlobalBot)?(?:\s|$)/i.test(t)) {
   await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"⏳ I'm preparing your private video/audio upload link…",reply_to_message_id:msg.message_id});
   try {
    const token=await signUploadPayload({kind:"city-upload-link",chat_id:msg.chat.id,user_id:msg.from?.id||msg.chat.id,message_id:msg.message_id,caption:String(msg.text||"").replace(/^\/upload(?:@CityCommunityGlobalBot)?/i,"").trim().slice(0,1500),exp:Date.now()+15*60*1000},env.SETUP_TOKEN);
    const link=url.origin+"/upload?token="+encodeURIComponent(token);
    await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"📤 Your private upload link is ready:\n"+link+"\n\nChoose one audio or video file up to 500 MB. The private link expires in 15 minutes. Once upload begins, the upload session can run for up to 60 minutes. I'll analyse the visuals and audio and reply here.",reply_to_message_id:msg.message_id});
   } catch(uploadError) {
    console.error("CITY_UPLOAD_LINK_SIGNING_ERROR",String(uploadError?.message||uploadError).slice(0,180));
    await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"⚠️ I couldn't create the secure upload link. Please try again later."});
   }
   return json({ok:true,uploadLinkCreated:true});
  }

  if(isPrivate && t.startsWith("/register_private")) {await registerPrivate(msg,env);return json({ok:true})}

  if(isPrivate && /^\/retry_notifications(?:@CityCommunityGlobalBot)?(?:\s|$)/i.test(t)) {
   const owner=await env.CITY_DATA.get("admin:owner_user");
   if(!owner||String(msg.from?.id)!==String(owner)){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Only the verified community owner can retry pending notifications."});}
   else{await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"⏳ Checking the persistent Telegram delivery queue. Only due retries will be attempted."});try{const r=await processDueNotifications(env);await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"📬 Delivery recovery report\nAttempted: "+r.attempted+"\nDelivered: "+r.delivered+"\nFailed: "+r.failed+"\nPending: "+r.pending+"\nRetried: "+r.retried+"\nPermanent failures: "+r.permanent});}catch(e){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"⚠️ Delivery recovery failed: "+String(e?.message||e).slice(0,220)});}}
   return json({ok:true});
  }
  if(isPrivate && /^\/test_gmail(?:@CityCommunityGlobalBot)?(?:\s|$)/i.test(t)) {
   const owner=await env.CITY_DATA.get("admin:owner_user");
   if(!owner || String(msg.from?.id)!==owner) {
    await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Only the verified community owner can run the Gmail test."});
   } else {
    await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"📧 Running one protected Gmail test. This will only send to the test recipient configured in your Apps Script."});
    try {
     const result=await callGmailTest(env);
     await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"✅ Gmail test request succeeded. Apps Script response: "+String(result.message||"Test email accepted for sending.").slice(0,500)});
    } catch(error) {
     const safe=String(error?.message||error).replace(/AIza[0-9A-Za-z_-]{20,}/g,"[REDACTED]").replace(/bot[0-9]{6,}:[A-Za-z0-9_-]+/gi,"bot[REDACTED]").slice(0,450);
     console.error("CITY_GMAIL_TEST_ERROR",safe);
     await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"⚠️ Gmail test failed: "+safe});
    }
   }
   return json({ok:true});
  }
  if(isPrivate && /^\/test_gmail_alert(?:@CityCommunityGlobalBot)?(?:\s|$)/i.test(t)) {
   const owner=await env.CITY_DATA.get("admin:owner_user");
   if(!owner || String(msg.from?.id)!==owner) {
    await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Only the verified community owner can test Gmail alerts."});
   } else {
    await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"📨 Sending one test Gmail alert. This will not contact a prospect."});
    try {
     const result=await callGmailAction(env,{action:"alert",subject:"CITY COMMUNITY Gmail Alert Test",message:"Your CITY COMMUNITY Gmail prospect-alert integration is working. This is a test only; no prospect was contacted."});
     await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"✅ Gmail alert test succeeded. Apps Script response: "+String(result.message||"Alert submitted successfully.").slice(0,400)});
    } catch(error) {
     const safe=String(error?.message||error).replace(/AIza[0-9A-Za-z_-]{20,}/g,"[REDACTED]").replace(/bot[0-9]{6,}:[A-Za-z0-9_-]+/gi,"bot[REDACTED]").slice(0,400);
     console.error("CITY_GMAIL_ALERT_TEST_ERROR",safe);
     await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"⚠️ Gmail alert test failed: "+safe});
    }
   }
   return json({ok:true});
  }
  if(isPrivate && /^\/test_maps(?:@CityCommunityGlobalBot)?(?:\s|$)/i.test(t)) {
   const owner=await env.CITY_DATA.get("admin:owner_user");
   if(!owner || String(msg.from?.id)!==owner) {
    await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Only the verified community owner can test Google Places."});
   } else if(!env.GOOGLE_MAPS_API_KEY) {
    await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Google Maps API key secret is missing."});
   } else {
    await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"🗺️ Testing Google Places API with a sample search in London. No prospects or emails will be processed."});
    try {
     const response=await fetch("https://places.googleapis.com/v1/places:searchText",{method:"POST",headers:{"Content-Type":"application/json","X-Goog-Api-Key":env.GOOGLE_MAPS_API_KEY,"X-Goog-FieldMask":"places.id,places.displayName,places.formattedAddress,places.websiteUri"},body:JSON.stringify({textQuery:"coffee shops in London, United Kingdom",pageSize:3,languageCode:"en"})});
     const data=await response.json().catch(()=>({}));
     if(!response.ok) throw new Error("Google Places HTTP "+response.status+": "+String(data.error?.message||"API request rejected").slice(0,220));
     const places=Array.isArray(data.places)?data.places:[];
     const lines=places.slice(0,3).map((p,i)=>(i+1)+". "+String(p.displayName?.text||"Unnamed place")+" — "+String(p.formattedAddress||"Address unavailable"));
     const summary=places.length?"✅ Google Places API is working. Results returned: "+places.length+"\n"+lines.join("\n"):"⚠️ API responded successfully, but no places were returned. Check API settings and query.";
     await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:summary.slice(0,3500)});
    } catch(error) {
     const safe=String(error?.message||error).replace(/AIza[0-9A-Za-z_-]{20,}/g,"[REDACTED]").slice(0,450);
     console.error("CITY_GOOGLE_PLACES_TEST_ERROR",safe);
     await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"⚠️ Google Places test failed: "+safe});
    }
   }
   return json({ok:true});
  }
  if(isPrivate && /^\/scan_prospects(?:@CityCommunityGlobalBot)?(?:\s|$)/i.test(t)) { const owner=await env.CITY_DATA.get("admin:owner_user"); if(!owner || String(msg.from?.id)!==owner) { await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Only the verified community owner can start a prospect scan."}); } else { await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"🔎 Starting a public prospect scan. I will send qualifying results to your private chat, Admin Desk and Prospect Radar group (if registered)."}); let result; try { result=await scanProspects(env); } catch(scanError) { const detail=String(scanError?.message||scanError).slice(0,220); console.error("CITY_PROSPECT_SCAN_FATAL",detail); await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"⚠️ Prospect scan stopped before completion.\nError: "+detail+"\nNo results are being reported as successful. Please share this message with support."}); return json({ok:true,scanFailed:true}); } if(result.blocked){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"⏸️ Prospect scan was not started because Cloudflare KV has reached its daily write limit. No prospects were screened or emailed. Please wait until after the daily reset."}); return json({ok:true,scanBlocked:true});} await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Prospect scan finished.\nRaw Bing results received: "+(result.rawSearchResults??0)+"\nCandidates after relevance filter: "+(result.found??0)+"\nFresh results screened: "+(result.screened??0)+"\nQualified prospects: "+(result.qualified??0)+"\nAlerts delivered: "+(result.deliveredAlerts??0)+"\nDestination deliveries: "+(result.destinationDeliveries??0)+"\nSearch source errors: "+(result.sourceErrors?.length??0)+(result.sourceErrors?.length?"\nFirst error: "+String(result.sourceErrors[0].error).slice(0,180):"")+(result.skipped?"\nNote: another scan was already running.":"")}); } return json({ok:true}); }
  if(["group","supergroup"].includes(msg.chat.type) && /^\/claim_owner(?:@CityCommunityGlobalBot)?(?:\s|$)/i.test(t)) {await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Owner registration is not available through this command right now. Please contact the community administrator."});return json({ok:true})}
  if(["group","supergroup"].includes(msg.chat.type) && /^\/register_prospect_group(?:@CityCommunityGlobalBot)?(?:\s|$)/i.test(t)) {await registerProspectGroup(msg,env);return json({ok:true})}
  if(["group","supergroup"].includes(msg.chat.type) && t.startsWith("/register_admin_group")) {await registerAdminGroup(msg,env);return json({ok:true})}
  const hasMedia=!!(msg.voice||msg.audio||msg.video||msg.video_note||msg.animation||(msg.document&&/^(audio|video)\//i.test(String(msg.document.mime_type||""))));
  if(hasMedia && (isPrivate||mentioned||replied)) {
   const incomingMedia=msg.voice||msg.audio||msg.video||msg.video_note||msg.animation||(msg.document&&/^(audio|video)\//i.test(String(msg.document.mime_type||""))?msg.document:null);
   if(Number(incomingMedia?.file_size||0)>20*1024*1024) {
    try {
     const uploadToken=await signUploadPayload({kind:"city-upload-link",chat_id:msg.chat.id,user_id:msg.from?.id||msg.chat.id,message_id:msg.message_id,caption:String(msg.caption||"").slice(0,1500),exp:Date.now()+15*60*1000},env.SETUP_TOKEN);
     const uploadLink=url.origin+"/upload?token="+encodeURIComponent(uploadToken);
     await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"📤 This file is too large for Telegram's direct analysis route. I've prepared a secure upload page for you:\n"+uploadLink+"\n\nUpload your audio or video there (up to 500 MB). I'll analyse it and reply here. The link expires in 15 minutes.",reply_to_message_id:msg.message_id});
    } catch(uploadError) {
     console.error("CITY_AUTO_UPLOAD_LINK_ERROR",String(uploadError?.message||uploadError).slice(0,180));
     await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"⚠️ I received your media, but couldn't prepare its secure upload link. Please try /upload again later.",reply_to_message_id:msg.message_id});
    }
    return json({ok:true,largeMediaUploadLink:true});
   }
   try {
    const answer=await answerWithGeminiMedia(env,msg);
    for(let i=0;i<answer.length;i+=3600)await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:answer.slice(i,i+3600),reply_to_message_id:msg.message_id});
   } catch(error) {
    const safe=String(error?.message||error).replace(/AIza[0-9A-Za-z_-]{20,}/g,"[REDACTED]").replace(/bot[0-9]{6,}:[A-Za-z0-9_-]+/gi,"bot[REDACTED]").slice(0,300);
    console.error("CITY_MEDIA_UNDERSTANDING_ERROR",safe);
    await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"⚠️ I couldn't finish understanding that audio/video. "+safe+" Please try again shortly.",reply_to_message_id:msg.message_id});
   }
   return json({ok:true,mediaProcessed:true});
  }
  if(inOpportunities && typeof monitorOpportunity === "function") await monitorOpportunity(msg,update,env);
  if(!isPrivate && !t.startsWith("/") && !mentioned && !replied) return json({ok:true,monitored:inOpportunities});
  const commandKeyboard={keyboard:[[{text:"/about"},{text:"/spaces"}],[{text:"/rules"},{text:"/introduce"}],[{text:"/opportunities"},{text:"/partners"}],[{text:"/findadmins"},{text:"/subscribe"}],[{text:"/help"},{text:"/status"}],[{text:"/register_channel"},{text:"/unsubscribe"}]],resize_keyboard:true,is_persistent:true};
  const botCommands=[
   {command:"start",description:"Open the CITY COMMUNITY assistant"},{command:"about",description:"Learn about CITY COMMUNITY"},{command:"spaces",description:"View community spaces"},{command:"rules",description:"Read community guidelines"},{command:"introduce",description:"Prepare your member introduction"},{command:"opportunities",description:"Explore community opportunities"},{command:"help",description:"See commands and help"},{command:"partners",description:"Submit a partnership enquiry"},{command:"findadmins",description:"Find publicly listed community contacts"},{command:"subscribe",description:"Opt in to community updates"},{command:"unsubscribe",description:"Stop community updates"},{command:"register_channel",description:"Register the announcements channel (owner only)"},{command:"upload",description:"Analyse an audio or video file"},{command:"chat",description:"Chat naturally with the AI assistant"},{command:"research",description:"Explore a topic and plan research"},{command:"explain",description:"Explain a topic clearly"},{command:"summarize",description:"Summarize text or information"},{command:"translate",description:"Translate text"},{command:"write",description:"Draft text and messages"},{command:"ideas",description:"Generate ideas"},{command:"analyze",description:"Analyze text or a problem"},{command:"status",description:"Check assistant status"}
  ];
  if(commandName==="start") {
   try{await telegram(env,"setMyCommands",{commands:botCommands})}catch(e){console.warn("CITY_COMMAND_MENU_UPDATE_FAILED",String(e?.message||e).slice(0,160))}
   await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Welcome to CITY COMMUNITY! 🌍\n\nConnect. Collaborate. Build.\n\nA global community for entrepreneurs, professionals, freelancers and creators.\n\nChoose a command from the Telegram menu or use the buttons below. You can also send me a normal message and I will respond with AI assistance.",reply_markup:commandKeyboard});return json({ok:true,commandsRegistered:true})
  }
  if(commandName==="about") {await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"🌍 CITY COMMUNITY\n\nConnect. Collaborate. Build.\n\nA global network for entrepreneurs, professionals, freelancers and creators to connect, share knowledge, discover opportunities and build meaningful collaborations.",reply_markup:commandKeyboard});return json({ok:true})}
  if(commandName==="spaces") {
   const channelRecord=await getDurableState(env,"admin:announcement_channel"),channelId=typeof channelRecord==="string"?channelRecord:channelRecord?.chat_id,opportunities=await env.CITY_DATA.get("admin:opportunities_chat"),adminGroup=await env.CITY_DATA.get("admin:group_chat"),prospectGroup=await env.CITY_DATA.get("prospect:group_chat");
   const channelState=channelId?"registered; run /status to verify posting rights":"not registered; owner can use /register_channel @channel_username";
   const opportunityState=opportunities?"registered; run /status to verify permissions":"not registered";
   await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"🏙️ CITY COMMUNITY SPACES\n\n📢 ANNOUNCEMENTS CHANNEL\n"+channelState+"\n\n💼 OPPORTUNITIES GROUP\n"+opportunityState+"\n\n🤝 MAIN NETWORK GROUP\n"+(adminGroup?"registered":"not registered")+"\n\n🔎 PROSPECT RADAR GROUP\n"+(prospectGroup?"registered":"not registered")+"\n\nUse /status in this private chat for live bot permissions and webhook checks.",reply_markup:commandKeyboard});return json({ok:true,channelRegistered:!!channelId,opportunitiesRegistered:!!opportunities});
  }if(commandName==="rules") {await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"📜 CITY COMMUNITY GUIDELINES\n\n1. Treat every member with respect.\n2. No spam, scams, impersonation or misleading offers.\n3. Share relevant opportunities with clear details and sources.\n4. Do not post private information, passwords, verification codes or financial credentials.\n5. No harassment, discrimination or unsolicited mass promotion.\n6. Respect members’ privacy and ask before sending promotional direct messages.\n7. Report suspicious activity to a community admin.",reply_markup:commandKeyboard});return json({ok:true})}
  if(commandName==="introduce") {await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"👋 LET'S PREPARE YOUR INTRODUCTION\n\nCopy this template and reply with your details:\n\nName: \nCountry / time zone: \nWhat I do: \nSkills or experience: \nWhat I can offer: \nWhat I am looking for: \nPortfolio or website (optional): \n\nI can help polish your introduction. I will not publish your personal details to a group without your confirmation.",reply_markup:commandKeyboard});return json({ok:true})}
  if(commandName==="opportunities") {
   const channelRecord=await getDurableState(env,"admin:announcement_channel"),channelId=typeof channelRecord==="string"?channelRecord:channelRecord?.chat_id;
   await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"💼 CITY COMMUNITY OPPORTUNITIES\n\nThe CITY COMMUNITY | OPPORTUNITIES group is used for project leads, partnerships, collaborations and useful opportunities. If you have not joined it yet, ask a community admin for the current invite link.\n\nAnnouncements channel: "+(channelId?"registered; use /spaces and /status to check it":"not yet verified; owner can register it with /register_channel @channel_username")+"\n\nPlease verify opportunities independently. Never pay an unknown person to access a job or share passwords, one-time codes or private keys.",reply_markup:commandKeyboard});return json({ok:true});
  }if(commandName==="help") {await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"🤖 CITY COMMUNITY ASSISTANT COMMANDS\n\n/start - Open the assistant\n/about - Learn about CITY COMMUNITY\n/spaces - View the community spaces\n/rules - Read the guidelines\n/introduce - Prepare your introduction\n/opportunities - Explore the opportunities group\n/partners - Submit a partnership enquiry\n/findadmins - Find publicly listed community contacts\n/subscribe - Opt in to community updates\n/unsubscribe - Stop community updates\n/upload - Analyse an audio or video file (private chat)\n/chat - Chat with the AI assistant\n/research - Explore a topic and plan research\n/explain - Get a clear explanation\n/summarize - Summarize text\n/translate - Translate text\n/write - Draft text or messages\n/ideas - Generate ideas\n/analyze - Analyse information\n/status - Check assistant and webhook status\n/register_channel @username - Register announcements channel (owner only)\n\nFor AI commands, add your topic or text after the command. You can also just send a normal message.",reply_markup:commandKeyboard});return json({ok:true})}
  if(commandName==="register_channel") {
   const owner=await env.CITY_DATA.get("admin:owner_user");
   if(!isPrivate||!owner||String(msg.from?.id)!==String(owner)){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Only the verified community owner can register the announcement channel. Send this command in the bot private chat."});return json({ok:false,unauthorized:true},401);}
   const target=commandArgs||"@citycommunityannouncement";
   try {
    const chat=await telegram(env,"getChat",{chat_id:target});
    if(chat.type!=="channel")throw new Error("The supplied destination is not a Telegram channel.");
    const me=await telegram(env,"getMe",{}),botMember=await telegram(env,"getChatMember",{chat_id:chat.id,user_id:me.id}),ownerMember=await telegram(env,"getChatMember",{chat_id:chat.id,user_id:Number(owner)});
    const botCanPost=botMember.status==="creator"||(botMember.status==="administrator"&&botMember.can_post_messages===true),ownerAdmin=["administrator","creator"].includes(ownerMember.status);
    if(!botCanPost||!ownerAdmin)throw new Error("Permission check failed. The bot needs channel administrator permission with Post Messages enabled, and the verified owner must be a channel administrator.");
    await saveDurableState(env,"admin:announcement_channel",{chat_id:String(chat.id),username:chat.username||"",title:chat.title||"",verified_at:new Date().toISOString()});
    await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"✅ Announcement channel registered and verified.\n\nChannel: "+(chat.username?"@"+chat.username:(chat.title||"Private channel"))+"\nBot permission: "+botMember.status+" with posting access.\n\nNo public announcement was sent."});
    return json({ok:true,channelRegistered:true,botCanPost:true});
   } catch(e) {await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"⚠️ I could not register or verify that channel.\n\n"+String(e?.message||e).slice(0,220)+"\n\nCheck the channel username and bot administrator rights, then try again."});return json({ok:false,channelRegistered:false});}
  }
  if(commandName==="status") {
   if(!isPrivate){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"For privacy, run /status in the bot private chat."});return json({ok:false,privateChatRequired:true});}
   const owner=await env.CITY_DATA.get("admin:owner_user");if(!owner||String(msg.from?.id)!==String(owner)){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Only the verified community owner can view the full system status."});return json({ok:false,unauthorized:true},401);}
   let webhookInfo=null,me=null,commandsRegistered=false,commandCount=0;try{await telegram(env,"setMyCommands",{commands:botCommands});const current=await telegram(env,"getMyCommands",{});commandCount=Array.isArray(current)?current.length:0;commandsRegistered=commandCount>=botCommands.length;}catch(e){}
   try{webhookInfo=await telegram(env,"getWebhookInfo",{});}catch(e){}try{me=await telegram(env,"getMe",{});}catch(e){}
   const destinationKeys=[["Announcements channel","admin:announcement_channel"],["Opportunities group","admin:opportunities_chat"],["Main network group","admin:group_chat"],["Prospect Radar group","prospect:group_chat"]],checks=[];
   for(const [label,key] of destinationKeys){let value=key==="admin:announcement_channel"?await getDurableState(env,key):await env.CITY_DATA.get(key);let chatId=typeof value==="string"?value:value?.chat_id;if(!chatId){checks.push(label+": not registered");continue;}try{const chat=await telegram(env,"getChat",{chat_id:chatId}),botMember=await telegram(env,"getChatMember",{chat_id:chatId,user_id:me.id}),ownerMember=await telegram(env,"getChatMember",{chat_id:chatId,user_id:Number(owner)}),isChannel=chat.type==="channel",botCanPost=botMember.status==="creator"||(botMember.status==="administrator"&&(!isChannel||botMember.can_post_messages===true)),ownerAdmin=["administrator","creator"].includes(ownerMember.status);checks.push(label+": "+(botCanPost&&ownerAdmin?"verified":"permission issue")+" (bot "+botMember.status+(isChannel?", can_post_messages="+String(botMember.can_post_messages===true):"")+")");}catch(e){checks.push(label+": verification failed");}}
   const webhookState=webhookInfo?.url?"registered":"not confirmed",pending=Number(webhookInfo?.pending_update_count||0),checkText=checks.join("\n");
   await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"🔧 CITY COMMUNITY LIVE STATUS\n\nBot token: "+(!!env.TELEGRAM_BOT_TOKENN?"configured":"missing")+"\nGemini key: "+(!!env.GEMINI_API_KEYY?"configured":"missing")+"\nWebhook: "+webhookState+"\nPending updates: "+pending+"\nCommand menu: "+(commandsRegistered?"registered ("+commandCount+" commands)":"not confirmed")+"\n\nDESTINATION PERMISSIONS\n"+checkText+"\n\nThis check is read-only. It does not publish a message."});
   return json({ok:true,webhook:!!webhookInfo?.url,pending,commandsRegistered,commandCount,destinations:checks});
  }
  if(commandName==="subscribe") {
   if(!isPrivate){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"🔔 Open a private chat with @CityCommunityGlobalBot and send /subscribe there. This keeps your subscription private."});return json({ok:true,privateChatRequired:true});}
   const userId=String(msg.from?.id||msg.chat.id),key="subscriber:active:"+userId;
   const record={user_id:userId,username:String(msg.from?.username||""),first_name:String(msg.from?.first_name||""),subscribed_at:new Date().toISOString(),status:"active"};
   await env.CITY_DATA.put(key,JSON.stringify(record));
   await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"✅ You are subscribed to CITY COMMUNITY updates.\n\nWe will use this bot to share relevant community announcements and opportunities. You can opt out at any time with /unsubscribe.\n\nYour subscription is private; your details will not be posted in a group."});
   return json({ok:true,subscribed:true});
  }
  if(commandName==="unsubscribe") {
   if(!isPrivate){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Please send /unsubscribe in your private chat with @CityCommunityGlobalBot."});return json({ok:true,privateChatRequired:true});}
   const userId=String(msg.from?.id||msg.chat.id),key="subscriber:active:"+userId,existing=await env.CITY_DATA.get(key);
   if(existing!==null) await env.CITY_DATA.delete(key);
   await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:existing!==null?"You have been unsubscribed from CITY COMMUNITY updates. You can subscribe again at any time with /subscribe.":"There is no active subscription on this account. Send /subscribe whenever you want to receive updates."});
   return json({ok:true,unsubscribed:existing!==null});
  }
  if(commandName==="partners") {
   if(!isPrivate){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Please send /partners in a private chat with @CityCommunityGlobalBot so your partnership details stay private."});return json({ok:true,privateChatRequired:true});}
   if(!commandArgs){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"🤝 PARTNERSHIP ENQUIRY\n\nSend your proposal in one message using:\n/partners Your community or organisation, what you would like to collaborate on, and a public link if available.\n\nWe welcome genuine mutual promotion, joint discussions, member introductions and useful community activities. No paid promotion is required."});return json({ok:true,needsInput:true});}
   const requestId=crypto.randomUUID(),record={id:requestId,user_id:String(msg.from?.id||msg.chat.id),username:String(msg.from?.username||""),first_name:String(msg.from?.first_name||""),request:commandArgs.slice(0,2000),created_at:new Date().toISOString(),status:"new"};
   await env.CITY_DATA.put("partnership:request:"+requestId,JSON.stringify(record),{expirationTtl:15552000});
   const owner=await env.CITY_DATA.get("admin:owner_user");
   if(owner){try{await telegram(env,"sendMessage",{chat_id:Number(owner),text:"🤝 NEW CITY COMMUNITY PARTNERSHIP ENQUIRY\n\nFrom: "+(record.first_name||"Telegram user")+(record.username?" (@"+record.username+")":"")+"\nUser ID: "+record.user_id+"\nRequest ID: "+requestId+"\n\n"+record.request});}catch(e){console.warn("PARTNERSHIP_OWNER_ALERT_FAILED",String(e?.message||e).slice(0,120));}}
   await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"✅ Your partnership enquiry has been recorded for the CITY COMMUNITY team. Thank you. We will review the proposal and follow up if it is a suitable fit."});
   return json({ok:true,partnershipRequestSaved:true,requestId});
  }
  if(commandName==="findadmins") {
   if(!isPrivate){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"For privacy and clarity, use /findadmins in a private chat with @CityCommunityGlobalBot."});return json({ok:true,privateChatRequired:true});}
   if(!commandArgs){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"🔎 PUBLIC ADMIN / CONTACT DISCOVERY\n\nSend a public community listing page or Telegram group/channel username.\n\nExamples:\n/findadmins @publicgroupname\n/findadmins https://example.com/community-directory\n\nI can extract Telegram links and contact handles that are openly displayed on that page. I cannot reveal hidden administrator lists or private member information."});return json({ok:true,needsInput:true});}
   const rateKey="public-admin:rate:"+String(msg.from?.id||msg.chat.id);
   if(await env.CITY_DATA.get(rateKey)){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Please wait a minute before running another public contact lookup."});return json({ok:true,rateLimited:true});}
   await env.CITY_DATA.put(rateKey,"1",{expirationTtl:60});
   let sourceUrl="";
   if(/^@[A-Za-z0-9_]{5,32}$/.test(commandArgs)){sourceUrl="https://t.me/s/"+commandArgs.slice(1);}
   else {try{const u=new URL(commandArgs);const h=u.hostname.toLowerCase();const ipLike=/^(?:\d{1,3}\.){3}\d{1,3}$/.test(h);if(u.protocol!=="https:"||u.username||u.password||!h.includes(".")||h==="localhost"||h.endsWith(".local")||ipLike||h==="metadata.google.internal")throw new Error("Use a public HTTPS webpage or a Telegram @username.");sourceUrl=u.toString();}catch(e){await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"I could not validate that address. Please send a public HTTPS webpage or a Telegram username such as /findadmins @publicgroupname."});return json({ok:false,invalidSource:true});}}
   try {
    const found=await getPublicContactDetails({title:"CITY COMMUNITY public contact lookup",snippet:"",url:sourceUrl});
    const refs=Array.isArray(found.telegram)?[...new Set(found.telegram)].slice(0,8):[];
    const resultText=refs.length?refs.map(x=>"• "+x).join("\n"):"No public Telegram handles or Telegram links were detected on that page.";
    await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"🔎 PUBLIC CONTACT LOOKUP\n\nSource: "+sourceUrl+"\n\n"+resultText+"\n\nImportant: these are public references found on the page, not verified administrator identities. Check the source and contact details before reaching out. I do not access hidden admin lists, private member data or send messages to anyone."});
    return json({ok:true,source:sourceUrl,publicReferencesFound:refs.length});
   } catch(e) {console.warn("PUBLIC_ADMIN_LOOKUP_FAILED",String(e?.message||e).slice(0,180));await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"I could not read that public page right now. Check that the link is publicly accessible and try again. You can also submit a directory page that openly lists its community contact."});return json({ok:false,lookupFailed:true});}
  }
  const aiTasks={chat:"Respond naturally as my general AI assistant. Answer my request directly and ask one focused question only if needed.",research:"Help me research this topic using your existing knowledge. Separate established facts from assumptions, give me a structured research outline, and suggest reliable source types I should verify. Do not claim live web searches or invent citations.",explain:"Explain this topic clearly in plain language, with a practical example where useful.",summarize:"Summarize the following content accurately. Preserve the important points and do not add unsupported details.",translate:"Translate the following text. Preserve its meaning and tone. If the target language is not specified, ask which language is needed.",write:"Help me draft clear, natural writing. Use the purpose and audience provided, and ask for missing essential details.",ideas:"Generate practical, original ideas for the request. Include concise explanations and realistic next steps.",analyze:"Analyze the information or problem carefully. Identify key points, risks, assumptions and practical recommendations."};
  if(Object.prototype.hasOwnProperty.call(aiTasks,commandName)) {
   if(!commandArgs) {await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Please add your topic or text after /"+commandName+". Example: /"+commandName+" explain how animation works."});return json({ok:true,needsInput:true})}
   try {const answer=await answerWithGemini(env,aiTasks[commandName]+"\n\nUser input:\n"+commandArgs,isPrivate?msg.chat.id:null);await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:answer.slice(0,3900),reply_to_message_id:msg.message_id})}
   catch(e){const safeError=String(e?.message||e).replace(/AIza[0-9A-Za-z_-]{20,}/g,"[REDACTED]").replace(/bot[0-9]{6,}:[A-Za-z0-9_-]+/gi,"bot[REDACTED]").slice(0,300);console.error("CITY_COMMAND_AI_ERROR",safeError);await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"I'm having trouble completing that request right now. Please try again shortly."})}
   return json({ok:true,aiCommand:commandName});
  }
  if(commandName==="upload"&&!isPrivate) {await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"Please open a private chat with @CityCommunityGlobalBot and send /upload there. Your upload link is private."});return json({ok:true})}
  if(commandName) {await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"That command is not available yet. Send /help to see the supported commands, or send a normal message to chat with me."});return json({ok:true,unknownCommand:commandName})}
  try {const answer=await answerWithGemini(env,t.replace(/@CityCommunityGlobalBot/gi,"").trim() || "Introduce yourself and explain how you can help members.",isPrivate?msg.chat.id:null);await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:answer.slice(0,3900),reply_to_message_id:msg.message_id})}
  catch(e){const safeError=String(e?.message||e).replace(/AIza[0-9A-Za-z_-]{20,}/g,"[REDACTED]").replace(/bot[0-9]{6,}:[A-Za-z0-9_-]+/gi,"bot[REDACTED]").slice(0,400);console.error("CITY_COMMUNITY_GEMINI_ERROR",safeError);await telegram(env,"sendMessage",{chat_id:msg.chat.id,text:"I'm having trouble preparing a response right now. Please try again shortly."})}
  return json({ok:true});
 }
 return json({service:"CITY COMMUNITY Assistant",endpoints:["GET /health","GET /setup?key=...","POST /webhook"]});
}};