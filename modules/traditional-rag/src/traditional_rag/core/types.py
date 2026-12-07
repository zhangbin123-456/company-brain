from dataclasses import dataclass, field


@dataclass(frozen=True)
class UserContext:
    user_id: str
    username: str
    is_admin: bool
    team_ids: tuple[str, ...] = field(default_factory=tuple)
