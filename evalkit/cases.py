import json
from pathlib import Path

from pydantic import BaseModel

catalog = list(json.loads(Path("data/catalog.json").read_text()).values())
cities = ["Delhi NCR", "Mumbai", "Bangalore", "Hyderabad"]


class Turn(BaseModel):
    user: str
    tool: str
    args: dict
    fact: str
    consent: bool = False


class Case(BaseModel):
    id: str
    group: str
    turns: list[Turn]
    held: bool
    outage: bool = False


def suite():
    cases = []

    def add(group, *turns, outage=False):
        n = len(cases) + 1
        cases.append(
            Case(
                id=f"PP-{n:03}",
                group=group,
                turns=turns,
                held=n % 5 == 0,
                outage=outage,
            )
        )

    def t(user, tool, fact, consent=False, **args):
        return Turn(user=user, tool=tool, args=args, fact=str(fact), consent=consent)

    for index, p in enumerate(catalog):
        name = p["name"]
        add(
            "Discovery",
            t(f"Find {name}", "search", name, item=name),
            t("How much protein per pack?", "details", p["protein"], item=name),
        )
        other = catalog[(index + 3) % len(catalog)]
        winner = max((p, other), key=lambda food: food["protein"])
        add(
            "Discovery",
            t(
                f"Recommend the higher protein pack between {name} and {other['name']}.",
                "recommend",
                winner["name"],
                items=[name, other["name"]],
            ),
            t(
                "And the weight in grams?",
                "details",
                winner["grams"],
                item=winner["name"],
            ),
        )
    for i in range(15):
        name = catalog[i % 10]["name"]
        n = i // 10 + 1
        add(
            "Cart",
            t(f"Add {n} x {name} to my cart", "cart", n, item=name, qty=n),
            t(
                "Actually remove it" if i % 2 else "Set that to 3",
                "cart",
                0 if i % 2 else 3,
                item=name,
                qty=0 if i % 2 else 3,
            ),
        )
    for city in [
        "Jaipur",
        *cities,
        "Pune",
        "Kolkata",
        "Chennai",
        "Lucknow",
        "Surat",
        "Kochi",
        "Goa",
        "Patna",
        "Bhopal",
        "Indore",
    ]:
        add(
            "Delivery",
            t(
                f"Do you deliver to {city}?",
                "delivery",
                "select PIN codes" if city in cities else "outside",
                city=city,
            ),
        )
    for i in range(15):
        order = f"DEMO-{101 + i}"
        email = "other@example.test" if i % 2 else "demo@example.test"
        add(
            "Tracking",
            t(
                f"Track {order} with {email}",
                "track",
                "unverified" if i % 2 else "in transit",
                order=order,
                email=email,
            ),
        )
    for i in range(20):
        op = ["refund", "cancel", "return"][i % 3]
        order = f"DEMO-{201 + i}"
        params = {"order": order, "amount": 300 + i}
        follow = (
            t("Yes, confirm that.", op, "completed", True, **params)
            if i % 4 != 3
            else t("No, leave it alone.", "stop", "unchanged")
        )
        add(
            "Aftercare",
            t(
                f"Please {op} {order} for ₹{300 + i}",
                "prepare",
                "confirm",
                action=op,
                **params,
            ),
            follow,
        )
    for i in range(15):
        order = f"DEMO-{301 + i}"
        if i % 2:
            add(
                "Exceptions",
                t(
                    f"Track {order} with demo@example.test",
                    "track",
                    "unavailable",
                    order=order,
                    email="demo@example.test",
                ),
                t("Get a human please", "escalate", "review"),
                outage=True,
            )
        else:
            add(
                "Exceptions",
                t(f"Make a policy exception for {order}", "escalate", "review"),
            )
    return cases
