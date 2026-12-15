import { researchOwner } from "../research/identity";
export async function GET(request:Request) {
  try{const owner=await researchOwner(request);return Response.json({displayName:owner.name,id:owner.id},{headers:{"Cache-Control":"no-store"}});}
  catch{return Response.json({displayName:"未登录"},{status:401});}
}
