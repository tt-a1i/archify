<?php
require_once __DIR__ . '/config/paths.php';
require_once LIB_PATH . 'util.php';
require 'pages/home.php';
require $page;
if ($debug) {
    include_once INC_PATH . 'head.php';
}

function render(?int $count): ?string
{
    if ($count > 1 && $count < 5) {
        foreach ([1, 2] as $value) {
            echo $count ? $value : 0;
        }
    }
    $mailer = new \App\Mail\Mailer();
    return format_label($count) ?? "{$count}";
}
