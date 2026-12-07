from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # Jira Insight
    jira_url: str = "https://jira.example.com"
    jira_user: str = "admin"
    jira_password: str = ""
    jira_schema_id: int = 3
    jira_vm_type_id: int = 86
    jira_cluster_type_id: int = 85
    jira_os_type_id: int = 92
    jira_physical_server_type_id: int = 83
    jira_application_type_id: int = 94
    jira_it_service_type_id: int = 110
    jira_db_instance_type_id: int = 88
    jira_storage_type_id: int = 87
    # Comma-separated type IDs to aggregate into one ci_type bucket
    jira_network_device_type_ids: str = "102,103,104,105"  # Router,Switch,Firewall,AP
    jira_pbx_type_ids: str = "120,121"                     # PBX Hardware, PBX Software

    def network_device_type_id_list(self) -> list[int]:
        return [int(x.strip()) for x in self.jira_network_device_type_ids.split(",") if x.strip()]

    def pbx_type_id_list(self) -> list[int]:
        return [int(x.strip()) for x in self.jira_pbx_type_ids.split(",") if x.strip()]

    # Zabbix
    zabbix_url: str = "https://zabbix.example.com"
    zabbix_user: str = "Admin"
    zabbix_password: str = ""
    zabbix_api_token: str = ""

    # vCenter #1 (опційно — якщо vcenter_host порожній, ці метрики вимкнені)
    vcenter_name: str = "vc1"   # префікс moid у БД, наприклад "vcsa8t"
    vcenter_host: str = ""
    vcenter_user: str = ""
    vcenter_password: str = ""
    vcenter_verify_ssl: bool = False

    # vCenter #2 (опційно — другий vCenter)
    vcenter2_name: str = "vc2"
    vcenter2_host: str = ""
    vcenter2_user: str = ""
    vcenter2_password: str = ""

    # Analysis thresholds
    metrics_period_days: int = 30
    cpu_oversized_threshold: float = 20.0
    cpu_undersized_threshold: float = 80.0
    ram_oversized_threshold: float = 40.0
    ram_undersized_threshold: float = 85.0
    disk_oversized_threshold: float = 20.0
    disk_undersized_threshold: float = 85.0
    cluster_split_threshold: float = 30.0

    # Windows Server licensing (per 2-core pack)
    dc_license_price_usd: float = 769.0
    standard_license_price_usd: float = 244.0

    # HTTP
    ssl_verify: bool = False
    request_delay: float = 0.3
    request_retries: int = 3

    # CORS — через кому: http://server,http://server:5173
    cors_origins: str = "http://localhost:5173,http://localhost:3000"

    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    # Auth — Active Directory + JWT (якщо ad_server порожній — auth вимкнена)
    ad_server: str = ""
    ad_domain: str = "epicentrk.ua"
    ad_base_dn: str = "DC=epicentrk,DC=ua"
    # Service account for LDAP user search (can be empty — search disabled if not set)
    ad_bind_user: str = ""
    ad_bind_password: str = ""
    jwt_secret: str = ""
    jwt_expire_hours: int = 8
    admin_users: str = "a.kovtun"

    @property
    def auth_enabled(self) -> bool:
        return bool(self.ad_server and self.jwt_secret)

    def admin_users_list(self) -> list[str]:
        return [u.strip().lower() for u in self.admin_users.split(",") if u.strip()]

    def vcenter_configs(self) -> list[tuple[str, str, str, str, bool]]:
        """List of (name, host, user, password, verify_ssl) for active vCenter instances."""
        result = []
        if self.vcenter_host:
            result.append((self.vcenter_name, self.vcenter_host, self.vcenter_user, self.vcenter_password, self.vcenter_verify_ssl))
        if self.vcenter2_host:
            result.append((self.vcenter2_name, self.vcenter2_host, self.vcenter2_user, self.vcenter2_password, self.vcenter_verify_ssl))
        return result


settings = Settings()
