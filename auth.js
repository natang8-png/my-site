// Accounts: login state, per-user grants, and saving progress to Supabase.
// The publishable key is meant to be public; row-level security in supabase/schema.sql guards the data.
(function(){
  var URL='https://pfoxbjttzfdhunkxhkvz.supabase.co', KEY='sb_publishable_-UFwu9rEcGomns606YfG7Q_ij2q_oQs';
  // Turn on once the Google provider is set up in Supabase (Authentication -> Sign In / Providers).
  var GOOGLE=false;

  // Content tree. A grant on a path opens it and everything under it.
  var TREE=[
    {path:'halacha', title:'הלכה', label:'שער הלכה (כל המדורים)'},
    // old: a level from before the שער > מדור names. Grants on it still work; the admin page no longer offers it (Natan, 2026-11-18).
    {path:'halacha/family', title:'טהרת המשפחה', old:true},
    {path:'halacha/family/harchakot', title:'הרחקות', label:'הלכה: הרחקות'},
    // Opens together with הרחקות: a grant on הרחקות opens it too (it can also have a grant of its own).
    {path:'halacha/family/yoledet', title:'יולדת', label:'הלכה: מעגל החיים (יולדת)'},
    // Opens only with its own grant (a wider grant does not cover it), for one week at a time.
    {path:'tumat-betulim', title:'טומאת בתולים', own:true, days:7, old:true},
    // שער הדרכה (Natan, 2026-11-18): each מדור opens with its own grant. 'leil-hachatuna' is now ליל הכלולות only.
    // label = the name in the admin page, where 'הלכה' alone would mix with שער הלכה.
    {path:'hadracha-halacha', title:'הלכה', label:'הדרכה: הלכה', own:true, days:7},
    {path:'hadracha-hashkafa', title:'השקפה', label:'הדרכה: השקפה', own:true, days:7},
    {path:'leil-hachatuna', title:'ליל הכלולות', label:'הדרכה: ליל הכלולות', own:true, days:7},
    // שער שלום בית (Natan, 2026-11-19): articles. A grant on 'shalom-bayit' opens them all; each article can also be opened alone.
    {path:'shalom-bayit', title:'שלום בית'},
    {path:'shalom-bayit/todah', title:'תודה, בבקשה, סליחה', label:'שלום בית: תודה, בבקשה, סליחה'},
    {path:'shalom-bayit/hakshava', title:'הקשבה', label:'שלום בית: הקשבה'},
    {path:'shalom-bayit/sheva-shaot', title:'שש שעות בשבוע', label:'שלום בית: שש שעות בשבוע'},
    {path:'shalom-bayit/shicha', title:'שיחה שמפרקת מטען', label:'שלום בית: שיחה שמפרקת מטען'},
    {path:'shalom-bayit/shicha-b', title:'שיחה שמפרקת מטען: השלבים הבאים', label:'שלום בית: השלבים הבאים בשיחה'}
  ];

  // Edit mode (admin only): on for this device until switched off from the warning line at the top.
  // ?edit in an address turns it on too. edit.js does the work once the account is known to be the admin's.
  var EDIT=false;
  try{ if(/[?&]edit\b/.test(location.search)) localStorage.setItem('editMode','1'); EDIT=localStorage.getItem('editMode')==='1' }catch(e){}
  window.EDIT=EDIT;
  function setEdit(on){
    try{ on?localStorage.setItem('editMode','1'):localStorage.removeItem('editMode') }catch(e){}
    var q=on?location.search:location.search.replace(/[?&]edit\b[^&]*/,'').replace(/^&/,'?');
    if(q!==location.search) location.replace(location.pathname+q+location.hash); else location.reload();
  }

  // A link from a "forgot password" mail (or one that expired). Read before the client takes the tokens out of the address.
  var H=location.hash||'', RECOVERY=/type=recovery/.test(H), AUTHERR=/error_code=|error=access_denied/.test(H)?H:'';

  var sb=null;
  try{ if(window.supabase) sb=window.supabase.createClient(URL,KEY) }catch(e){}

  var state={user:null, profile:null, grants:[]};
  var ready=(async function(){
    if(!sb) return state;
    // Demo link (Natan, 2026-11-18, preview addresses only: <branch>.my-site-c18.pages.dev, never the live site): ?demo=pending shows the site as a student who signed up and is not approved yet,
    // with no sign-in. No grants, nothing saved or sent. Stays on in this tab until ?demo=off or the brown bar's button.
    try{
      if(/[?&]demo=off\b/.test(location.search)) sessionStorage.removeItem('demo');
      else if(/[?&]demo=pending\b/.test(location.search)){ sessionStorage.setItem('demo','pending'); sessionStorage.removeItem('demoReq') }
      if(sessionStorage.getItem('demo')==='pending'&&/\.my-site-c18\.pages\.dev$/.test(location.hostname)){
        state.user={id:'00000000-0000-0000-0000-000000000000',email:'demo'};
        state.profile={first_name:'תלמיד',last_name:'שממתין לאישור',phone:'000',is_admin:false};
        state.grants=[]; state.viewAs={as:'student',paths:[],demo:true};
        return state;
      }
    }catch(e){}
    try{
      var s=(await sb.auth.getSession()).data.session;
      if(!s) return state;
      state.user=s.user;
      var p=await sb.from('profiles').select('*').eq('id',s.user.id).maybeSingle();
      state.profile=p.data||null;
      var g=await sb.from('grants').select('*').eq('user_id',s.user.id);
      state.grants=g.data||[];
      viewAs();
      if(!state.viewAs) touch();
    }catch(e){}
    return state;
  })();

  // "צפייה כ..." (preview, Natan 2026-11-18): the admin sees the site as a guest, or as a student with chosen מדורים.
  // Set from /map/ (localStorage 'viewAs'); only the admin's own account can turn it on. Nothing is saved while it is on.
  function viewAs(){
    var v=null; try{ v=JSON.parse(localStorage.getItem('viewAs')||'null') }catch(e){}
    if(!v||!(state.profile&&state.profile.is_admin)) return;
    state.viewAs=v; state.realUser=state.user;
    if(v.as==='guest'){ state.user=null; state.profile=null; state.grants=[]; return }
    state.profile={id:state.user.id, first_name:'תלמיד', last_name:'לדוגמה', phone:'000', is_admin:false};
    state.grants=(v.paths||[]).map(function(p){return {user_id:state.user.id, path:p, mode:v.mode||'study'}});
  }
  function setViewAs(v){ try{ if(!v){ sessionStorage.removeItem('demo'); sessionStorage.removeItem('demoReq') } }catch(e){} try{ v?localStorage.setItem('viewAs',JSON.stringify(v)):localStorage.removeItem('viewAs') }catch(e){} }
  function viewBar(){
    var v=state.viewAs; if(!v) return;
    var b=document.createElement('div'); b.className='view-as'; b.dir='rtl';
    b.style.cssText='position:sticky;top:0;z-index:60;display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap;padding:8px 12px;background:#7a4b00;color:#fff;font-size:.95rem';
    var names=(v.paths||[]).map(function(p){var n=TREE.find(function(x){return x.path===p});return n?(n.label||n.title):p});
    b.innerHTML=v.demo?'<b>👁 דוגמה: תלמיד שנרשם ועוד לא אושר</b><button type="button" style="background:#fff;color:#7a4b00;border:0;border-radius:999px;padding:4px 12px;cursor:pointer">יציאה מהדוגמה</button>'
      :'<b>👁 תצוגה כ'+(v.as==='guest'?'אורח (לא מחובר)':'תלמיד'+(names.length?' · פתוח לו: '+names.join(', '):' בלי הרשאות'))+'</b>'+
      '<a href="/map/" style="color:#fff">החלפה</a><button type="button" style="background:#fff;color:#7a4b00;border:0;border-radius:999px;padding:4px 12px;cursor:pointer">חזרה לתצוגת מנהל</button>';
    b.querySelector('button').onclick=function(){setViewAs(null);location.href=location.pathname};
    document.body.insertBefore(b,document.body.firstChild);
  }

  function touch(){
    try{
      var k='seen:'+state.user.id, last=+sessionStorage.getItem(k)||0;
      if(Date.now()-last<10*60e3) return;
      sessionStorage.setItem(k,Date.now());
    }catch(e){}
    sb.from('profiles').update({last_seen:new Date().toISOString()}).eq('id',state.user.id).then(function(){});
  }

  // 'study' (text + quiz) or null. (Until 2026-11-18 there were also 'read' and 'quiz'; any live grant now opens everything.)
  // A grant counts between its opening time (if scheduled) and its closing time (if any).
  function live(g){ var now=new Date(); return (!g.starts_at||new Date(g.starts_at)<=now)&&(!g.expires_at||new Date(g.expires_at)>now) }
  function access(path){
    if(state.profile&&state.profile.is_admin) return 'study';
    var best=null, own=TREE.some(function(n){return n.path===path&&n.own});
    state.grants.forEach(function(g){
      if(!live(g)) return;
      // Natan, 2026-11-18: a permission includes everything — reading and the quiz. Old 'read' / 'quiz' grants open everything too.
      if(path===g.path||(!own&&path.indexOf(g.path+'/')===0)) best='study'
    });
    var node=TREE.find(function(n){return n.path===path});
    if(node&&node.with&&access(node.with)) best='study'
    return best;
  }

  function name(){
    var p=state.profile||{};
    return (p.first_name||p.last_name?[p.first_name,p.last_name].filter(Boolean).join(' '):p.full_name)||(state.user&&state.user.email)||'';
  }
  // Google sign-ups arrive without a phone number; ask them to complete their details.
  function incomplete(){ return !!(state.profile&&!state.profile.is_admin&&!state.profile.phone) }

  // Account link at the top of every page.
  function paintBar(){
    var main=document.querySelector('main'); if(!main) return;
    var bar=document.createElement('div'); bar.className='acct';
    var next=encodeURIComponent(location.pathname+location.hash);
    if(state.user){
      bar.innerHTML=(state.profile&&state.profile.is_admin?'<a href="/admin/">ניהול</a><span>·</span><a href="/map/">מפת האתר</a><span>·</span>'+(EDIT?'':'<button type="button" class="link" data-edit-on>מצב עריכה</button><span>·</span>'):'')+
        '<a class="acct-name" href="/me/" title="האזור האישי"></a>'+(incomplete()?'<span>·</span><a href="/login/?complete=1&next='+next+'">השלמת פרטים</a>':'')+'<span>·</span><button type="button" class="link" data-out>יציאה</button>';
      bar.querySelector('.acct-name').textContent=name();
      var eo=bar.querySelector('[data-edit-on]'); if(eo) eo.onclick=function(){setEdit(true)};
      bar.querySelector('[data-out]').onclick=async function(){if(state.viewAs){setViewAs(null);location.reload();return}await sb.auth.signOut();location.reload()};
    } else {
      bar.innerHTML='<a href="/login/?next='+next+'">כניסה / הרשמה</a>';
    }
    main.insertBefore(bar,main.firstChild);
  }
  ready.then(function(){
    viewBar();
    if(location.pathname.indexOf('/login')===0) return;
    // A password-reset link that landed on another page (e.g. the home page): choose the new password first.
    if(RECOVERY){ location.replace('/login/?reset=1'); return }
    // A student the admin added still has the default password: change it before anything else.
    if(state.profile&&state.profile.must_change_pw){ location.replace('/login/?change=1&next='+encodeURIComponent(location.pathname+location.hash)); return }
    paintBar();
    if(!EDIT||state.viewAs) return;
    if(state.profile&&state.profile.is_admin){ var es=document.createElement('script'); es.src='/edit.js?v=4'; document.body.appendChild(es) }
    else setEdit(false);
  });

  window.SITE={sb:sb, ready:ready, setEdit:setEdit, state:state, access:access, live:live, name:name, incomplete:incomplete, GOOGLE:GOOGLE, TREE:TREE, recovery:RECOVERY, authError:AUTHERR,
    setViewAs:setViewAs,
    loadReads:async function(ch){ if(!state.user) return null; if(state.viewAs) return []; var r=await sb.from('reads').select('section').eq('user_id',state.user.id).eq('chapter',ch); return r.error?null:(r.data||[]).map(function(x){return String(x.section)}) },
    saveRead:function(ch,sec,on){ if(!state.user||state.viewAs) return; var q=on?sb.from('reads').upsert({user_id:state.user.id,chapter:ch,section:+sec}):sb.from('reads').delete().eq('user_id',state.user.id).eq('chapter',ch).eq('section',+sec); q.then(function(){}) },
    // A section's quiz: the score and the chosen answers (the answers column comes with supabase/v8.sql; without it, score only).
    saveQuiz:function(ch,sec,score,total,answers){ if(!state.user||state.viewAs) return; var row={user_id:state.user.id,chapter:ch,section:+sec,score:score,total:total};
      sb.from('quiz_results').insert(Object.assign({answers:answers||null},row)).then(function(r){ if(r.error) sb.from('quiz_results').insert(row).then(function(){}) }) },
    // The current round of a chapter's quiz: results since the last reset (the latest per section), oldest first.
    loadQuiz:async function(ch){ if(!state.user) return null; if(state.viewAs) return {since:null,rows:[]};
      var z=await sb.from('quiz_resets').select('reset_at').eq('user_id',state.user.id).eq('chapter',ch).order('reset_at',{ascending:false}).limit(1);
      var since=!z.error&&z.data&&z.data[0]?z.data[0].reset_at:null;
      var q=sb.from('quiz_results').select('*').eq('user_id',state.user.id).eq('chapter',ch).order('taken_at');
      if(since) q=q.gt('taken_at',since);
      var r=await q; if(r.error) return null;
      var last={}; (r.data||[]).forEach(function(x){last[x.section]=x});
      return {since:since, rows:Object.keys(last).map(function(k){return last[k]})} },
    // Reset the whole quiz of a chapter: nothing is deleted, a new round starts (the admin sees every round).
    resetQuiz:async function(ch){
      try{localStorage.removeItem('iq:'+ch);localStorage.removeItem('quiz:'+ch)}catch(e){}
      if(!state.user) return null;
      var r=await sb.from('quiz_resets').insert({user_id:state.user.id,chapter:ch});
      return r.error||null },
    // Undo the latest reset of a chapter's quiz (the older round comes back). Needs supabase/v10.sql (a delete policy on quiz_resets).
    undoReset:async function(ch){
      if(!state.user) return null;
      var z=await sb.from('quiz_resets').select('id').eq('user_id',state.user.id).eq('chapter',ch).order('reset_at',{ascending:false}).limit(1);
      if(z.error) return z.error;
      if(!z.data||!z.data[0]) return null;
      var r=await sb.from('quiz_resets').delete().eq('id',z.data[0].id);
      return r.error||null },
    // The only place a quiz is reset: a button with a warning, and a way back from the latest reset. Used by /me/ and /admin/.
    quizResetControls:async function(host,ch){
      if(!state.user){host.innerHTML='';return}
      var q=await this.loadQuiz(ch), answered=q?q.rows.length:0, since=q&&q.since;
      var d=since?new Date(since).toLocaleDateString('he-IL',{day:'numeric',month:'numeric',year:'numeric'})+' '+new Date(since).toLocaleTimeString('he-IL',{hour:'2-digit',minute:'2-digit'}):'';
      host.innerHTML='<div class="qreset">'+
        (answered?'<button type="button" class="link" data-qreset>איפוס השאלון</button>':'')+
        (since?'<button type="button" class="link" data-qundo>ביטול האיפוס האחרון</button><span class="me-meta"> (בוצע ב־'+d+')</span>':'')+
        '<span class="qmsg" role="status"></span></div>';
      var self=this, msg=host.querySelector('.qmsg');
      var rb=host.querySelector('[data-qreset]'), ub=host.querySelector('[data-qundo]');
      if(rb)rb.onclick=async function(){
        if(!confirm('לאפס את כל השאלון של המדור?\n\nאפשר יהיה לענות מחדש על כל השאלות, וכפתור "הבא" ייסגר שוב בכל סעיף עד שתענה. התשובות הקודמות נשמרות, ואפשר לבטל את האיפוס האחרון.'))return;
        var err=await self.resetQuiz(ch);
        if(err){msg.textContent='האיפוס לא הצליח: '+err.message;return}
        location.reload();
      };
      if(ub)ub.onclick=async function(){
        if(!confirm('לבטל את האיפוס האחרון?\n\nהתשובות מהסבב הקודם יחזרו להופיע.'))return;
        var err=await self.undoReset(ch);
        if(err){msg.textContent='הביטול לא הצליח: '+err.message;return}
        location.reload();
      };
    }
  };
})();
