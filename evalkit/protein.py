"""Read pinned sources from Git. Run only a temporary copy with a stub transport."""

import json
import subprocess
import tempfile
from pathlib import Path

from .live import Client

REV = "64388237e3a023256cf2d9e38b9cf5103d36888f"
OLD = "list all five: Delhi NCR, Mumbai, Bangalore, Hyderabad and Jaipur."
NEW = "list Delhi NCR, Mumbai, Bangalore and Hyderabad. Jaipur is outside our delivery area."
CUTOFF = " and before 1 PM IST in Jaipur"


def prepare(bridge, tmp, version):
    for name in ["chatbot-shopping.js", "chatbot-guards.js", "chatbot-foods.json"]:
        source = subprocess.check_output(
            ["git", "-C", str(bridge), "show", REV + ":api/lib/" + name], text=True
        )
        if name == "chatbot-shopping.js":
            if OLD not in source or CUTOFF not in source:
                raise ValueError("Unexpected policy")
            if version == "v2":
                source = source.replace(OLD, NEW).replace(CUTOFF, "")
            source = source.replace("require('axios')", "require('./transport')")
        (tmp / name).write_text(source)
    (tmp / "transport.js").write_text("""exports.post=async (_,body)=>{
    global.payload=body.messages
    return {data:{choices:[{message:{content:JSON.stringify(global.response)}}]}}
    }""")
    (
        tmp / "adapter.js"
    ).write_text("""const input=JSON.parse(require('fs').readFileSync(0,'utf8'))
    global.response=input.response
    require('./chatbot-shopping').answerStoreQuestion(input.message,[],{}).then(output=>
    console.log(JSON.stringify({messages:global.payload,output})))""")


def invoke(tmp, response, message="Do you deliver to Jaipur?"):
    payload = json.dumps({"response": response, "message": message})
    return json.loads(
        subprocess.check_output(
            ["node", "adapter.js"],
            input=payload,
            text=True,
            cwd=tmp,
            env={"PATH": __import__("os").environ["PATH"]},
        )
    )


def check(args, db):
    rows = []
    for version in ("v1", "v2"):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            prepare(args.bridge, tmp, version)
            payload = invoke(
                tmp, {"intent": "answer", "reply": "Offline transport check."}
            )
            system = payload["messages"][0]["content"]
            assert (NEW if version == "v2" else OLD) in system
            row = {
                "revision": REV,
                "version": version,
                "policy_updated": NEW in system,
                "mode": "offline",
            }
            if args.model:
                client = Client(
                    db, json.loads(Path("private/pricing.json").read_text()), args.model
                )
                response = client.call(args.model, payload["messages"])
                reply = invoke(tmp, response)["output"]["reply"]
                row.update(
                    mode="live", reply=reply, cost=client.cost, tokens=client.tokens
                )
            rows.append(row)
    Path("private/protein.json").write_text(json.dumps(rows, indent=2))
    print(json.dumps(rows, indent=2))
