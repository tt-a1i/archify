<?php
use App\Mail\Mailer as Sender;

abstract class HomePage extends BasePage implements Renderable, Cacheable
{
    public function send()
    {
        return Sender::send();
    }

    abstract public function title(): string;
}
