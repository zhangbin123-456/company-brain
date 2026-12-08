import Link from "next/link";
import { Logo } from "./logo";

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="wrap wrap-wide">
        <div className="site-footer-top">
          <div className="site-footer-brand">
            <Logo />
            <p>
              企业知识中台。把散落的知识，变成员工随时能问、答案带依据、管理员管得住的可信资产。
            </p>
          </div>
          <div className="site-footer-cols">
            <div>
              <h5>前台 · 业务消费</h5>
              <Link href="/app">问公司大脑</Link>
              <Link href="/app/library">文件库</Link>
              <Link href="/app/settings">我的设置</Link>
            </div>
            <div>
              <h5>后台 · 知识库管理</h5>
              <Link href="/admin">管理后台</Link>
              <Link href="/admin/review">文件审核</Link>
              <Link href="/admin/users">用户管理</Link>
            </div>
            <div>
              <h5>功能</h5>
              <a href="#capabilities">三档权限上传</a>
              <a href="#capabilities">管理员审核</a>
              <a href="#capabilities">多轮对话问答</a>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
