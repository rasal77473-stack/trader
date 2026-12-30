import vinext from "vinext/server/fetch-handler";
import { handleApi } from "./api";
export default {async fetch(request:Request,env:any,ctx:any){if(new URL(request.url).pathname.startsWith('/api/'))return handleApi(request,env);return vinext.fetch(request,env,ctx)}};
