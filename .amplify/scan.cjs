const fs=require("fs"),path=require("path");
const dir=".amplify/synth-out";
const files=fs.readdirSync(dir).filter(f=>f.endsWith(".json")&&f.includes("template"));

for(const f of files){
  const t=JSON.parse(fs.readFileSync(path.join(dir,f),"utf8"));
  for(const [id,r] of Object.entries(t.Resources||{})){
    const docs=[];
    if(r.Properties?.PolicyDocument) docs.push(r.Properties.PolicyDocument);
    if(Array.isArray(r.Properties?.Policies)) for(const p of r.Properties.Policies) docs.push(p.PolicyDocument);
    for(const d of docs) for(const s of [].concat(d.Statement||[])){
      const res=[].concat(s.Resource||[]);
      if(s.Effect==="Allow"&&res.some(x=>x==="*")) console.log(f,id,JSON.stringify(s.Action));
    }
    if(r.Type==="AWS::Cognito::IdentityPool") console.log(f,id,"allowUnauth",r.Properties.AllowUnauthenticatedIdentities);
  }
}
