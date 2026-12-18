(function(){
  'use strict';
  if (!window.markdownit) return;
  const md = window.markdownit({html:false, breaks:true, linkify:false, maxNesting:24});
  const validate = md.validateLink;
  md.validateLink = href => validate(href) && /^(?:https?:\/\/|mailto:|\/(?!\/)|#|\.\.?\/)/i.test(href);
  const rules = md.renderer.rules;
  rules.text = (tokens,i,options,env) => env.inLink
    ? md.utils.escapeHtml(tokens[i].content)
    : FF.renderText(tokens[i].content,env.mentions);
  rules.link_open = (tokens,i,options,env,self) => {
    env.inLink = true;
    tokens[i].attrSet('target','_blank');
    tokens[i].attrSet('rel','noopener noreferrer nofollow');
    return self.renderToken(tokens,i,options);
  };
  rules.link_close = (tokens,i,options,env,self) => {
    env.inLink=false;
    return self.renderToken(tokens,i,options);
  };
  const renderImage = rules.image;
  rules.image = (tokens,i,options,env,self) => {
    const t=tokens[i];
    t.attrSet('loading','lazy');
    t.attrSet('referrerpolicy','no-referrer');
    t.attrSet('class','inline-img');
    return renderImage(tokens,i,options,env,self);
  };
  window.forumMarkdown = item => md.render(String(item.body||''),{mentions:item.mentions||[],inLink:false});
})();
