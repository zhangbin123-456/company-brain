from dataclasses import dataclass, field


@dataclass(frozen=True)
class UserContext:
    user_id: str
    username: str
    is_admin: bool
    # S0.5(team 档)：team 成员可见 team source；由 x-ff-team-ids header / FF_TEAM_IDS env 注入。
    team_ids: tuple[str, ...] = field(default_factory=tuple)
