import yaml, json
# (method, path, tag, summary, auth, roles, body_example, success, errors, extra)
E = lambda *codes: list(codes)
R = [
 ("post","/v1/auth/register","Auth","Register a learner account (role is always learner)",False,"public",{"email":"new@edusphere.dev","password":"Passw0rd!x","name":"New Learner","tenantSlug":"orion"},201,E(400,409,429),{}),
 ("post","/v1/auth/login","Auth","Login, returns access JWT (15 min) + rotating refresh token",False,"public",{"email":"learner@edusphere.dev","password":"Demo@1234"},200,E(400,401,429),{}),
 ("post","/v1/auth/refresh","Auth","Rotate refresh token; reuse of a rotated token revokes the whole family",False,"public",{"refreshToken":"<refresh>"},200,E(401),{}),
 ("post","/v1/auth/logout","Auth","Revoke refresh token family",False,"public",{"refreshToken":"<refresh>"},204,E(400),{}),
 ("get","/v1/auth/me","Auth","Current user",True,"any",None,200,E(401),{}),
 ("get","/v1/courses","Courses","Catalog (published, tenant-scoped). Filters q, category, mine=true; pagination page/pageSize<=100",True,"any",None,200,E(400,401),{"params":["page","pageSize","q","category","mine"]}),
 ("post","/v1/courses","Courses","Create course (owner = caller)",True,"author|instructor|admin",{"title":"Testing 101","description":"Intro","category":"qa","priceCents":0,"sequential":True},201,E(400,403),{}),
 ("get","/v1/courses/{id}","Courses","Course with topics, server-computed lesson states, assessment eligibility, certificate requirements",True,"any (published) / staff (draft)",None,200,E(404),{}),
 ("patch","/v1/courses/{id}","Courses","Update course; increments version; audited",True,"course author|instructor",{"title":"New title"},200,E(400,403,404),{}),
 ("post","/v1/courses/{id}/publish","Courses","Change status (published|draft|archived)",True,"course author|instructor",{"status":"published"},200,E(400,403),{}),
 ("delete","/v1/courses/{id}","Courses","Soft delete (also removes course documents from AI retrieval)",True,"owner|admin",None,204,E(403,404),{}),
 ("get","/v1/courses/{id}/history","Courses","Change history (audit log)",True,"course staff",None,200,E(403),{}),
 ("post","/v1/courses/{id}/staff","Courses","Assign staff role on a course",True,"owner|admin",{"userId":"<uuid>","staffRole":"assessor"},201,E(400,403),{}),
 ("post","/v1/courses/{id}/prerequisites","Courses","Add prerequisite course",True,"course author|instructor",{"prereqCourseId":"<uuid>"},201,E(403,404),{}),
 ("post","/v1/courses/{id}/topics","Course hierarchy","Add topic",True,"course author|instructor",{"title":"Basics"},201,E(400,403),{}),
 ("post","/v1/courses/{id}/lessons","Course hierarchy","Add lesson (optional prerequisites, video asset); triggers AI re-index",True,"course author|instructor",{"topicId":"<uuid>","title":"Intro","content":"...","prereqLessonIds":[]},201,E(400,403),{}),
 ("get","/v1/lessons/{id}","Progress","Lesson content; 403 LESSON_LOCKED if not unlocked for the caller",True,"enrolled learner / staff",None,200,E(403,404),{}),
 ("patch","/v1/lessons/{id}","Course hierarchy","Edit lesson; audited; re-index",True,"course author|instructor",{"content":"updated"},200,E(403,404),{}),
 ("post","/v1/lessons/{id}/complete","Progress","Mark complete (idempotent). Server re-checks sequential/prerequisite unlock inside a transaction",True,"enrolled learner",None,200,E(403,404),{}),
 ("get","/v1/lessons/{id}/playback","Integrations","MOCK video: short-lived signed playback URL, only for unlocked lessons",True,"enrolled learner / staff",None,200,E(403,404),{}),
 ("get","/v1/media/{assetId}","Integrations","MOCK video stream redirect; verifies HMAC signature + expiry",False,"signed URL",None,302,E(403),{"params":["exp","sig"]}),
 ("post","/v1/courses/{id}/enroll","Enrollment","Enroll (idempotent; 201 created / 200 existing). Paid course -> pending_payment + mock checkout",True,"learner",None,201,E(403,404),{}),
 ("get","/v1/me/enrollments","Enrollment","My enrollments with progress",True,"any",None,200,E(401),{}),
 ("post","/v1/payments/{ref}/mock-complete","Enrollment","MOCK hosted checkout: emits a signed payment.succeeded webhook",True,"payer",None,200,E(404),{}),
 ("post","/v1/webhooks/mockpay","Enrollment","MOCK payment webhook. Header x-mockpay-signature: t=<unix>,v1=<hmac-sha256(t.body)>; 5 min tolerance; deduped by event id",False,"signature",{"id":"evt_1","type":"payment.succeeded","data":{"checkoutRef":"mockpay_cs_0123456789abcdef"}},200,E(400,401,404),{}),
 ("post","/v1/courses/{id}/assessments","Assessments","Create assessment with version 1 questions (answer keys stored server-side only)",True,"course author|instructor",{"title":"Quiz","afterLessonId":None,"maxAttempts":3,"timeLimitSec":300,"passPercent":60,"questions":[{"id":"q1","type":"single","prompt":"2+2?","options":[{"id":"a","text":"3"},{"id":"b","text":"4"}],"correct":["b"],"points":1}]},201,E(400,403),{}),
 ("get","/v1/assessments/{id}","Assessments","Assessment metadata + caller eligibility (questions only for staff)",True,"any with access",None,200,E(404),{}),
 ("post","/v1/assessments/{id}/versions","Assessments","Publish new immutable question version",True,"course author|instructor",{"changeNote":"Fix q2 key","questions":[]},201,E(400,403),{}),
 ("get","/v1/assessments/{id}/versions","Assessments","Version history",True,"course staff",None,200,E(403),{}),
 ("post","/v1/assessments/{id}/attempts","Attempts","Start or resume attempt. Enrollment row lock -> attempt limit cannot be raced. Reasons: LESSON_GATE_INCOMPLETE, ATTEMPT_LIMIT_REACHED, PAST_DUE, NOT_ENROLLED",True,"enrolled learner",None,201,E(403,404),{}),
 ("get","/v1/assessments/{id}/attempts","Attempts","Attempts (own, or all for staff)",True,"learner/staff",None,200,E(404),{}),
 ("post","/v1/attempts/{id}/submit","Attempts","Submit answers; server grades deterministically. Strict schema (score/passed fields rejected). Duplicate submits return the original result (duplicate=true). Late -> 409 ATTEMPT_EXPIRED",True,"attempt owner",{"answers":{"q1":"b","q3":["b","c"]},"submitKey":"uuid-from-client"},200,E(400,404,409),{}),
 ("get","/v1/attempts/{id}","Attempts","Attempt result",True,"owner/staff",None,200,E(403,404),{}),
 ("post","/v1/assessments/{id}/reevaluate","Grading","Re-evaluate graded attempts of fromVersion with toVersion key; audited; returns certificatesToReview",True,"course instructor|assessor",{"fromVersion":1,"toVersion":2,"reason":"Answer key corrected"},200,E(403,404,409),{}),
 ("post","/v1/courses/{id}/assignments","Assignments","Create assignment with rubric",True,"course author|instructor",{"title":"Mini project","rubric":[{"id":"correctness","criterion":"Correct","max":10}],"passPercent":50},201,E(400,403),{}),
 ("get","/v1/assignments/{id}","Assignments","Assignment",True,"any with access",None,200,E(404),{}),
 ("post","/v1/assignments/{id}/submissions","Submissions","Submit (Idempotency-Key header required; same key -> same submission, 200 duplicate=true)",True,"enrolled learner",{"textAnswer":"my answer","fileKey":None},201,E(400,403),{"headers":["Idempotency-Key"]}),
 ("get","/v1/assignments/{id}/submissions","Submissions","Submissions (own / all for staff) with latest grade",True,"learner/staff",None,200,E(404),{}),
 ("post","/v1/submissions/{id}/grade","Grading","Grade with rubric; each grade is a new revision; re-grade requires reason; no self-grading",True,"course assessor|instructor",{"scores":{"correctness":8},"feedback":"Good","reason":"initial"},201,E(400,403,404),{}),
 ("get","/v1/assignments/{id}/calendar.ics","Integrations","MOCK calendar: ICS file for due date",True,"any with access",None,200,E(404),{}),
 ("post","/v1/uploads","Integrations","MOCK object storage: presigned PUT URL (pdf,txt,png,jpg,zip <=2MB)",True,"any",{"filename":"work.txt","contentType":"text/plain","sizeBytes":5},201,E(400),{}),
 ("put","/v1/storage/{key}","Integrations","MOCK storage upload via signed URL",False,"signed URL",None,200,E(403,404),{"params":["exp","sig"]}),
 ("post","/v1/courses/{id}/certificate","Certificates","Claim certificate. Server checks lessons/assessments/assignments; idempotent (201 new / 200 existing)",True,"enrolled learner",None,201,E(403),{}),
 ("get","/v1/me/certificates","Certificates","My certificates",True,"any",None,200,E(401),{}),
 ("get","/v1/certificates/verify/{serial}","Certificates","Public verification (non-sensitive fields only)",False,"public",None,200,E(400,404),{}),
 ("post","/v1/certificates/{id}/revoke","Certificates","Revoke certificate (audited)",True,"admin",{"reason":"Issued in error"},200,E(403,404),{}),
 ("get","/v1/me/notifications","Notifications","My notifications",True,"any",None,200,E(401),{}),
 ("post","/v1/notifications/{id}/read","Notifications","Mark read",True,"owner",None,204,E(404),{}),
 ("get","/v1/admin/report","Admin","Course reporting",True,"admin",None,200,E(403),{}),
 ("get","/v1/admin/users","Admin","Users (paginated)",True,"admin",None,200,E(403),{}),
 ("post","/v1/admin/users","Admin","Create user with role",True,"admin",{"email":"a@b.dev","name":"Ann","password":"Passw0rd!","role":"assessor"},201,E(400,403,409),{}),
 ("get","/v1/admin/audit","Admin","Audit log",True,"admin",None,200,E(403),{}),
 ("get","/v1/admin/failed-jobs","Admin","Failed background jobs",True,"admin",None,200,E(403),{}),
 ("post","/v1/admin/failed-jobs/retry","Admin","Controlled recovery: retry failed jobs (idempotent handlers)",True,"admin",None,200,E(403),{}),
 ("post","/v1/ai/ask","AI","Grounded study assistant (SSE stream: meta, token*, done). Rate limit 20/min/user. 503 AI_UNAVAILABLE / AI_DISABLED never blocks core flows",True,"any",{"question":"Are tuples immutable?","courseId":None,"history":[]},200,E(400,429,503),{"sse":True}),
 ("post","/v1/ai/feedback","AI","Rate an answer (+1/-1) with optional correction",True,"owner of request",{"aiRequestId":"<uuid>","rating":-1,"correction":"..."},201,E(400,404),{}),
 ("get","/v1/ai/analytics/courses/{id}","Analytics","Transparent at-risk analytics (FastAPI computes, Express owns data)",True,"course instructor|assessor",None,200,E(403,503),{}),
 ("post","/v1/ai/agent/runs","Agent","Start at-risk outreach agent; pauses at awaiting_approval",True,"course instructor",{"courseId":"<uuid>"},201,E(403,503),{}),
 ("get","/v1/ai/agent/runs/{id}","Agent","Agent run state (checkpointed)",True,"course instructor",None,200,E(404),{}),
 ("post","/v1/ai/agent/runs/{id}/decision","Agent","Human approval / rejection; sending is idempotent per learner",True,"course instructor",{"approve":True,"note":"ok"},200,E(403,404),{}),
]
ERR = {400:"Validation error (VALIDATION_ERROR, MALFORMED_JSON, ...)",401:"UNAUTHENTICATED / TOKEN_INVALID / BAD_CREDENTIALS",403:"FORBIDDEN / ROLE_REQUIRED / NOT_COURSE_STAFF / LESSON_LOCKED / NOT_ENROLLED / NOT_ELIGIBLE / CSRF_ORIGIN",404:"NOT_FOUND (also returned for other tenants' resources)",409:"Conflict (DUPLICATE, ATTEMPT_EXPIRED, EMAIL_TAKEN)",429:"Rate limited",503:"Dependency unavailable (AI_UNAVAILABLE, AI_DISABLED, ANALYTICS_UNAVAILABLE)"}
paths = {}
for m,p,tag,summ,auth,roles,body,ok,errs,extra in R:
    op = {"tags":[tag],"summary":summ,"description":f"Roles: {roles}","responses":{str(ok):{"description":"Success"}}}
    if auth: op["security"]=[{"bearer":[]}]
    else: op["security"]=[]
    params=[{"name":n.strip("{}"),"in":"path","required":True,"schema":{"type":"string"}} for n in p.split("/") if n.startswith("{")]
    params+= [{"name":q,"in":"query","schema":{"type":"string"}} for q in extra.get("params",[])]
    params+= [{"name":h,"in":"header","required":True,"schema":{"type":"string","minLength":8}} for h in extra.get("headers",[])]
    params.append({"$ref":"#/components/parameters/RequestId"})
    op["parameters"]=params
    if body is not None: op["requestBody"]={"required":True,"content":{"application/json":{"example":body,"schema":{"type":"object"}}}}
    if extra.get("sse"): op["responses"][str(ok)]["content"]={"text/event-stream":{"example":'event: meta\ndata: {"grounded":true,"sources":[{"n":1,"title":"Variables and types"}],"prompt_version":"qa.v2"}\n\nevent: token\ndata: "Tuples "\n\nevent: done\ndata: {}\n\n'}}
    for e in errs: op["responses"][str(e)]={"description":ERR[e],"content":{"application/json":{"schema":{"$ref":"#/components/schemas/Error"}}}}
    paths.setdefault(p,{})[m]=op
paths["/health"]={"get":{"tags":["Ops"],"summary":"Liveness (no DB) - use to wake free-tier service","security":[],"responses":{"200":{"description":"ok"}}}}
paths["/ready"]={"get":{"tags":["Ops"],"summary":"Readiness (DB check)","security":[],"responses":{"200":{"description":"ready"},"503":{"description":"not ready"}}}}
paths["/metrics"]={"get":{"tags":["Ops"],"summary":"Prometheus-style metrics","security":[],"responses":{"200":{"description":"text"}}}}
spec={"openapi":"3.0.3","info":{"title":"EduSphere API","version":"1.0.0","description":"Primary business API (Express). Versioned under /v1. Errors: {error:{code,message,details?,requestId}}. Send x-request-id to correlate logs. Pagination: page, pageSize (max 100) -> meta{page,pageSize,total,totalPages}. Rate limits: auth 30/min/IP, AI 20/min/user. Idempotency: enrollment (natural key), attempt submit (attempt row state), assignment submissions (Idempotency-Key), certificates (one per enrollment), webhooks (event id). MOCK providers: payment (mockpay), email (outbox table), video, object storage, LLM."},
 "servers":[{"url":"http://localhost:4000"},{"url":"https://edusphere-api.onrender.com"}],
 "components":{"securitySchemes":{"bearer":{"type":"http","scheme":"bearer","bearerFormat":"JWT"}},
  "parameters":{"RequestId":{"name":"x-request-id","in":"header","required":False,"schema":{"type":"string"}}},
  "schemas":{"Error":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"details":{},"requestId":{"type":"string"}},"required":["code","message"]}}}}},
 "paths":paths}
open("apps/api/openapi.yaml","w").write(yaml.safe_dump(spec,sort_keys=False,width=200))
# Postman
items={}
for m,p,tag,summ,auth,roles,body,ok,errs,extra in R:
    url="{{baseUrl}}"+p.replace("{","{{").replace("}","}}")
    req={"name":summ[:80],"request":{"method":m.upper(),"header":[{"key":"Content-Type","value":"application/json"}]+([{"key":"Idempotency-Key","value":"{{$guid}}"}] if extra.get("headers") else []),"url":url,
         **({"auth":{"type":"bearer","bearer":[{"key":"token","value":"{{accessToken}}","type":"string"}]}} if auth else {"auth":{"type":"noauth"}})}}
    if body is not None: req["request"]["body"]={"mode":"raw","raw":json.dumps(body,indent=2)}
    if p=="/v1/auth/login": req["event"]=[{"listen":"test","script":{"exec":["const j=pm.response.json(); pm.collectionVariables.set('accessToken', j.accessToken); pm.collectionVariables.set('refreshToken', j.refreshToken); pm.test('200', ()=>pm.response.to.have.status(200));"]}}]
    items.setdefault(tag,[]).append(req)
pm={"info":{"name":"EduSphere API","schema":"https://schema.getpostman.com/json/collection/v2.1.0/collection.json","description":"Run 'Login' first; token is stored automatically. Demo password Demo@1234 (synthetic)."},
    "variable":[{"key":"baseUrl","value":"http://localhost:4000"},{"key":"accessToken","value":""},{"key":"refreshToken","value":""},{"key":"id","value":""},{"key":"ref","value":""},{"key":"serial","value":""},{"key":"key","value":""},{"key":"assetId","value":""}],
    "item":[{"name":k,"item":v} for k,v in items.items()]}
open("docs/postman_collection.json","w").write(json.dumps(pm,indent=2))
print(len(R),"endpoints")
