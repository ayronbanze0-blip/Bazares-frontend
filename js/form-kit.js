/* Sokofy Form Kit — camada ADITIVA para formulários de criação
   (novoproduto, anuncio, historia, newreels). Não altera a lógica de
   submissão nem os IDs: só lê o DOM. Mostra uma barra fina de progresso
   e marca a bolinha numerada de cada secção (.form-sec-label) a verde
   quando os campos obrigatórios (label com "*") estão preenchidos. */
(function(){
  'use strict';
  var state = null;
  function $all(r, s){ return Array.prototype.slice.call((r||document).querySelectorAll(s)); }

  function stepNodes(label){
    var out=[], n=label.nextElementSibling;
    while(n && !n.classList.contains('form-sec-label')){ out.push(n); n=n.nextElementSibling; }
    return out;
  }
  function analyse(step){
    var req=[], any=false;
    step.nodes.forEach(function(n){
      $all(n, '.fg, .af-field').concat(n.matches&&n.matches('.fg, .af-field')?[n]:[]).forEach(function(g){
        var lb=g.querySelector('label'); var ctls=$all(g, 'input:not([type=file]):not([type=hidden]),select,textarea');
        if(!ctls.length) return;
        var filled = ctls.some(function(c){ return (c.type==='checkbox'||c.type==='radio') ? c.checked : String(c.value||'').trim()!==''; });
        if(filled) any=true;
        if(lb && /\*/.test(lb.textContent)) req.push({name:lb.textContent.replace('*','').trim(), ok:filled});
      });
      if(n.querySelector('img[src],video[src],canvas')) any=true;
    });
    return {req:req, any:any};
  }
  function render(){
    if(!state) return;
    var done=0, total=state.steps.length;
    state.steps.forEach(function(s){
      var a=analyse(s), missing=a.req.filter(function(r){return !r.ok;});
      var ok = a.req.length ? missing.length===0 : a.any;
      s.missing=missing.map(function(m){return m.name;}); s.hasReq=a.req.length>0; s.any=a.any;
      if(ok) done++;
      s.label.classList.toggle('fk-done', ok);
    });
    var rv=[];
    state.steps.forEach(function(s){
      var st = s.missing.length ? ['miss','Falta: '+s.missing.join(', ')] : (s.hasReq||s.any ? ['ok', s.hasReq?'Completo':'Preenchido'] : ['opt','Opcional']);
      rv.push('<div class="fk-rv-row"><span>'+s.title+'</span><b class="'+st[0]+'">'+st[1]+'</b></div>');
    });
    var q='';
    if(window.bzQuality && state.review){
      try{ var r=window.bzQuality(), lvl=r.score>=80?'high':(r.score>=50?'mid':'low'), txt=r.score>=80?'Excelente':(r.score>=50?'Bom — dá para melhorar':'Fraco — completa mais campos');
        q='<div class="fk-q fk-q--'+lvl+'"><div class="fk-q-head"><span>Qualidade do anúncio</span><b>'+r.score+'%</b></div><div class="fk-q-track"><i style="width:'+r.score+'%"></i></div><p>'+txt+'</p>'+(r.tips.length?'<ul>'+r.tips.map(function(t){return '<li>'+t+'</li>';}).join('')+'</ul>':'')+'</div>';
      }catch(e){}
    }
    if(state.review) state.review.innerHTML=q+rv.join('');
    var pct=Math.round(done/total*100);
    if(state.rvLabel) state.rvLabel.classList.toggle('fk-done', pct===100);
    state.fill.style.width=pct+'%';
    state.track.setAttribute('aria-valuenow', pct);
    state.txt.textContent = done+' de '+total+(pct===100?' · pronto a publicar':' secções');
    state.bar.classList.toggle('is-ready', pct===100);
  }
  function schedule(){ if(state && !state.t){ var st=state; st.t=setTimeout(function(){ st.t=0; if(state===st) render(); }, 120); } }
  function teardown(){
    if(!state) return;
    if(state.t){ clearTimeout(state.t); state.t=0; }
    if(state.mo) state.mo.disconnect();
    state.card.removeEventListener('input', schedule);
    state.card.removeEventListener('change', schedule);
    state.card.removeEventListener('click', schedule);
    state.steps.forEach(function(s){ s.label.classList.remove('fk-done'); });
    (state.rvExtra||[]).forEach(function(e){ if(e&&e.parentNode) e.parentNode.removeChild(e); });
    if(state.bar.parentNode) state.bar.parentNode.removeChild(state.bar);
    state=null;
  }
  function init(card){
    teardown();
    var labels=$all(card, ':scope > .form-sec-label');
    if(labels.length<2) return;
    var steps=labels.map(function(l){ var b=l.querySelector('b'); return {label:l, nodes:stepNodes(l), title:l.textContent.replace(b?b.textContent:'','').replace(/\(.*?\)/g,'').replace(/\s+/g,' ').trim()}; });
    var rvLabel=null, rvBox=null, rvHint=null;
    var last=steps[steps.length-1], sel='[id$="-submit"],#pm-progress-wrap,#pm-actions', anchor=null;
    for(var i=0;i<last.nodes.length;i++){ var n=last.nodes[i]; if((n.matches&&n.matches(sel))||(n.querySelector&&n.querySelector(sel))){ anchor=n; break; } }
    if(anchor){
      rvLabel=document.createElement('div'); rvLabel.className='form-sec-label fk-rv-label';
      rvLabel.innerHTML='<b>'+(steps.length+1)+'</b> Revisão';
      rvHint=document.createElement('p'); rvHint.className='form-sec-hint'; rvHint.textContent='Confirme que está tudo certo antes de '+(card.id==='co-form'?'enviar':'publicar');
      rvBox=document.createElement('div'); rvBox.className='fk-rv'; rvBox.setAttribute('aria-live','polite');
      anchor.parentNode.insertBefore(rvLabel,anchor); anchor.parentNode.insertBefore(rvHint,anchor); anchor.parentNode.insertBefore(rvBox,anchor);
    }
    var bar=document.createElement('div');
    bar.className='fk-bar'; bar.setAttribute('aria-label','Progresso do formulário');
    bar.innerHTML='<div class="fk-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i class="fk-fill"></i></div><span class="fk-txt"></span>';
    card.insertBefore(bar, card.firstChild);
    state={card:card, bar:bar, steps:steps, review:rvBox, rvLabel:rvLabel, rvExtra:[rvLabel,rvHint,rvBox], fill:bar.querySelector('.fk-fill'),
      track:bar.querySelector('.fk-track'), txt:bar.querySelector('.fk-txt'), t:0};
    card.addEventListener('input', schedule); card.addEventListener('change', schedule); card.addEventListener('click', schedule);
    state.mo=new MutationObserver(schedule); state.mo.observe(card,{childList:true,subtree:true,attributes:true,attributeFilter:['src','value','class']});
    render();
  }
  window.BazaresFormKit={ missing:function(){ if(!state) return []; var m=[]; state.steps.forEach(function(s){ m=m.concat(s.missing||[]); }); return m; } };


  function scan(){
    var lab=document.querySelector('#view .card > .form-sec-label');
    if(!lab){ if(state && !document.body.contains(state.card)) teardown(); return; }
    var card=lab.parentElement;
    if(!state || state.card!==card || !card.contains(state.bar)) init(card);
  }
  var tm=0;
  new MutationObserver(function(){ clearTimeout(tm); tm=setTimeout(scan,150); }).observe(document.documentElement,{childList:true,subtree:true});
  document.addEventListener('bz:spa-leave', teardown);
  if(document.readyState!=='loading') scan(); else document.addEventListener('DOMContentLoaded', scan);
})();
