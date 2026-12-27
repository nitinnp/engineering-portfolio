package demo.commissions;

import io.swagger.v3.oas.annotations.OpenAPIDefinition;
import io.swagger.v3.oas.annotations.info.Info;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;

@SpringBootApplication
@OpenAPIDefinition(info = @Info(title = "Broker commission review", version = "1.0",
        description = "Compare synthetic USD commission entries against an agreed rate. No data is stored."))
public class CommissionApplication {
    public static void main(String[] args) {
        SpringApplication.run(CommissionApplication.class, args);
    }

    @Bean
    CommissionEngine commissionEngine() {
        return new CommissionEngine();
    }
}
